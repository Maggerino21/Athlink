-- Announcements and pinned messages.
--
-- * An announcement is a row in `messages` with `announcement` set. Its body is
--   the title on the first line and the text after it, so apps from before this
--   show all of it, the word filter and reports cover it, and removing it empties
--   it like any message. The app shows no sender; `sender_id` is kept, since
--   reports and account deletion need to know who wrote it.
-- * It is from the team, not a person: it gets through mute and blocks. Only a
--   team admin can send one.
-- * `pinned_at` puts a message at the top of the chat. Team admins only. A pin
--   goes out as its own 'pin' event: older apps ignore it, where an 'update' of
--   an old message would have left a hole in their thread.

ALTER TABLE public.messages
  ADD COLUMN IF NOT EXISTS announcement boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS pinned_at timestamptz;
CREATE INDEX IF NOT EXISTS messages_pinned ON public.messages (club_id, pinned_at DESC) WHERE pinned_at IS NOT NULL;

CREATE OR REPLACE FUNCTION public.send_announcement(p_title text, p_text text, p_pin boolean, p_client_id uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_title text := left(btrim(regexp_replace(coalesce(p_title, ''), '\s+', ' ', 'g')), 80);
  v_text  text := left(btrim(coalesce(p_text, ''), E' \n\r\t'), 1500);
  v_id    uuid;
BEGIN
  IF NOT public.is_team_admin() THEN RAISE EXCEPTION 'Only a team admin can send an announcement'; END IF;
  IF v_title = '' THEN RAISE EXCEPTION 'Write a title first'; END IF;
  INSERT INTO public.messages (club_id, sender_id, client_id, announcement, body, pinned_at)
  VALUES (public.user_club_id(), auth.uid(), p_client_id, true,
          v_title || CASE WHEN v_text = '' THEN '' ELSE E'\n' || v_text END,
          CASE WHEN p_pin THEN now() END)
  ON CONFLICT (client_id) DO NOTHING
  RETURNING id INTO v_id;
  RETURN coalesce(v_id, (SELECT id FROM public.messages WHERE client_id = p_client_id AND sender_id = auth.uid()));
END $$;

CREATE OR REPLACE FUNCTION public.set_message_pinned(p_id uuid, p_pinned boolean)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT public.is_team_admin() THEN RAISE EXCEPTION 'Only a team admin can pin messages'; END IF;
  UPDATE public.messages SET pinned_at = CASE WHEN p_pinned THEN now() END
   WHERE id = p_id AND club_id = public.user_club_id() AND deleted_at IS NULL
     AND (pinned_at IS NOT NULL) IS DISTINCT FROM p_pinned;
  IF NOT FOUND AND NOT EXISTS (SELECT 1 FROM public.messages
       WHERE id = p_id AND club_id = public.user_club_id() AND deleted_at IS NULL) THEN
    RAISE EXCEPTION 'This message is gone';
  END IF;
END $$;

REVOKE ALL ON FUNCTION public.send_announcement(text, text, boolean, uuid),
  public.set_message_pinned(uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.send_announcement(text, text, boolean, uuid),
  public.set_message_pinned(uuid, boolean) TO authenticated;

CREATE OR REPLACE FUNCTION public.broadcast_message() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM realtime.send(
    jsonb_build_object(
      'id', NEW.id, 'client_id', NEW.client_id, 'sender_id', NEW.sender_id,
      'body', NEW.body, 'created_at', NEW.created_at, 'deleted_at', NEW.deleted_at,
      'image_path', NEW.image_path, 'image_w', NEW.image_w, 'image_h', NEW.image_h,
      'video_path', NEW.video_path, 'video_secs', NEW.video_secs, 'mentions', to_jsonb(NEW.mentions),
      'announcement', NEW.announcement, 'pinned_at', NEW.pinned_at,
      'reply', (SELECT jsonb_build_object('id', o.id, 'sender_id', o.sender_id, 'body', left(o.body, 200),
                         'image_path', o.image_path, 'video_path', o.video_path, 'deleted_at', o.deleted_at,
                         'announcement', o.announcement)
                  FROM public.messages o WHERE o.id = NEW.reply_to)),
    CASE WHEN TG_OP = 'INSERT' THEN 'message'
         WHEN NEW.deleted_at IS NULL AND NEW.pinned_at IS DISTINCT FROM OLD.pinned_at THEN 'pin'
         ELSE 'update' END,
    'chat:' || NEW.club_id::text,
    true);
  RETURN NULL;
END $$;

CREATE OR REPLACE FUNCTION public.chat_unread() RETURNS integer
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT least(count(*), 99)::int FROM public.messages m
  WHERE m.club_id = public.user_club_id() AND public.user_role() = 'athlete'
    AND m.sender_id <> auth.uid() AND m.deleted_at IS NULL
    AND (m.announcement OR NOT EXISTS (SELECT 1 FROM public.user_blocks b
                    WHERE b.blocker_id = auth.uid() AND b.blocked_id = m.sender_id))
    AND m.created_at > coalesce((SELECT last_read_at FROM public.chat_reads WHERE profile_id = auth.uid()),
                                (SELECT created_at FROM public.profiles WHERE id = auth.uid()))
$$;

CREATE OR REPLACE FUNCTION public.push_on_message() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_name    text := (SELECT full_name FROM public.profiles WHERE id = NEW.sender_id);
  v_replied uuid := (SELECT sender_id FROM public.messages WHERE id = NEW.reply_to);
  v_no      text := coalesce(left(NEW.body, 140), CASE WHEN NEW.video_path IS NULL THEN '📷 Bilde' ELSE '🎥 Video' END);
  v_en      text := coalesce(left(NEW.body, 140), CASE WHEN NEW.video_path IS NULL THEN '📷 Photo' ELSE '🎥 Video' END);
  v_data    jsonb := jsonb_build_object('screen', 'chat', 'kind', 'message', 'message_id', NEW.id);
  v_more    boolean := position(E'\n' IN coalesce(NEW.body, '')) > 0;
  v_ids     uuid[] := ARRAY(
    SELECT p.id FROM public.profiles p
      LEFT JOIN public.chat_reads r ON r.profile_id = p.id
     WHERE p.club_id = NEW.club_id AND p.role = 'athlete' AND p.removed_at IS NULL
       AND p.id <> NEW.sender_id
       AND (NEW.announcement OR (NOT coalesce(r.muted, false)
       AND NOT EXISTS (SELECT 1 FROM public.user_blocks b
                        WHERE b.blocker_id = p.id AND b.blocked_id = NEW.sender_id))));
BEGIN
  -- From the team, to everyone: its title, and no name.
  IF NEW.announcement THEN
    PERFORM public.push_to(v_ids,
      '📣 ' || split_part(NEW.body, E'\n', 1), '📣 ' || split_part(NEW.body, E'\n', 1),
      CASE WHEN v_more THEN 'Kunngjøring. Trykk for å lese.' ELSE 'Kunngjøring' END,
      CASE WHEN v_more THEN 'Announcement. Tap to read.' ELSE 'Announcement' END,
      v_data || jsonb_build_object('kind', 'announcement'));
    RETURN NULL;
  END IF;

  -- One notification each: mentioned first, then replied to, then everyone else.
  PERFORM public.push_to(ARRAY(SELECT x FROM unnest(v_ids) x WHERE x = ANY (NEW.mentions)),
    v_name || ' nevnte deg', v_name || ' mentioned you', v_no, v_en, v_data);
  PERFORM public.push_to(ARRAY(SELECT x FROM unnest(v_ids) x WHERE x = v_replied AND x <> ALL (NEW.mentions)),
    v_name || ' svarte deg', v_name || ' replied to you', v_no, v_en, v_data);
  PERFORM public.push_to(ARRAY(SELECT x FROM unnest(v_ids) x WHERE x IS DISTINCT FROM v_replied AND x <> ALL (NEW.mentions)),
    v_name, v_name, v_no, v_en, v_data);
  RETURN NULL;
END $$;
