-- ════════════════════════════════════════════════════════════════════════════
-- Replies and @mentions in the team chat.
--
-- `reply_to` points at the answered message; the quote is always read from that
-- row, so removing the original also empties every quote of it. `mentions` holds
-- the players named in the text (the phone works them out, the server keeps only
-- active teammates). Both change the notification's title and nothing else: a
-- player who muted the chat still hears nothing.
-- ════════════════════════════════════════════════════════════════════════════

ALTER TABLE public.messages
  ADD COLUMN reply_to uuid REFERENCES public.messages(id) ON DELETE SET NULL,
  ADD COLUMN mentions uuid[] NOT NULL DEFAULT '{}';
CREATE INDEX messages_reply_to ON public.messages (reply_to) WHERE reply_to IS NOT NULL;

-- Two new optional arguments. Replaced rather than overloaded, so app versions
-- that send the old five still resolve to one function.
DROP FUNCTION public.send_message(text, uuid, text, integer, integer);
CREATE FUNCTION public.send_message(
  p_body text, p_client_id uuid,
  p_image_path text DEFAULT NULL, p_image_w integer DEFAULT NULL, p_image_h integer DEFAULT NULL,
  p_reply_to uuid DEFAULT NULL, p_mentions uuid[] DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_club uuid := public.user_club_id();
  v_id   uuid;
  v_body text := nullif(left(btrim(coalesce(p_body, '')), 2000), '');
BEGIN
  IF v_club IS NULL OR public.user_role() <> 'athlete' THEN
    RAISE EXCEPTION 'Only players can write in the team chat';
  END IF;
  IF v_body IS NULL AND p_image_path IS NULL THEN RAISE EXCEPTION 'Write something first'; END IF;

  IF p_image_path IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM storage.objects o
    WHERE o.bucket_id = 'chat-images' AND o.name = p_image_path
      AND o.owner_id = auth.uid()::text
      AND (storage.foldername(o.name))[1] = v_club::text
  ) THEN
    RAISE EXCEPTION 'Photo not found';
  END IF;

  INSERT INTO public.messages (club_id, sender_id, body, client_id, image_path, image_w, image_h, reply_to, mentions)
  VALUES (v_club, auth.uid(), v_body, p_client_id, p_image_path,
          CASE WHEN p_image_path IS NOT NULL THEN p_image_w END,
          CASE WHEN p_image_path IS NOT NULL THEN p_image_h END,
          -- An original that was removed meanwhile, or isn't this team's: send it as a plain message.
          (SELECT m.id FROM public.messages m
            WHERE m.id = p_reply_to AND m.club_id = v_club AND m.deleted_at IS NULL),
          CASE WHEN v_body IS NULL THEN '{}'::uuid[] ELSE
            ARRAY(SELECT p.id FROM public.profiles p
                   WHERE p.id = ANY (coalesce(p_mentions, '{}')) AND p.club_id = v_club
                     AND p.role = 'athlete' AND p.removed_at IS NULL AND p.id <> auth.uid()) END)
  ON CONFLICT (client_id) DO NOTHING
  RETURNING id INTO v_id;
  IF v_id IS NULL THEN
    SELECT id INTO v_id FROM public.messages WHERE client_id = p_client_id AND sender_id = auth.uid();
  END IF;

  INSERT INTO public.chat_reads (profile_id, last_read_at) VALUES (auth.uid(), now())
  ON CONFLICT (profile_id) DO UPDATE SET last_read_at = now();
  RETURN v_id;
END $$;
REVOKE ALL ON FUNCTION public.send_message(text, uuid, text, integer, integer, uuid, uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.send_message(text, uuid, text, integer, integer, uuid, uuid[]) TO authenticated;

-- The live payload carries the quote, so a phone never has to fetch it.
CREATE OR REPLACE FUNCTION public.broadcast_message() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM realtime.send(
    jsonb_build_object(
      'id', NEW.id, 'client_id', NEW.client_id, 'sender_id', NEW.sender_id,
      'body', NEW.body, 'created_at', NEW.created_at, 'deleted_at', NEW.deleted_at,
      'image_path', NEW.image_path, 'image_w', NEW.image_w, 'image_h', NEW.image_h,
      'mentions', to_jsonb(NEW.mentions),
      'reply', (SELECT jsonb_build_object('id', o.id, 'sender_id', o.sender_id, 'body', left(o.body, 200),
                         'image_path', o.image_path, 'deleted_at', o.deleted_at)
                  FROM public.messages o WHERE o.id = NEW.reply_to)),
    CASE WHEN TG_OP = 'INSERT' THEN 'message' ELSE 'update' END,
    'chat:' || NEW.club_id::text,
    true);
  RETURN NULL;
END $$;

CREATE OR REPLACE FUNCTION public.push_on_message() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_name    text := (SELECT full_name FROM public.profiles WHERE id = NEW.sender_id);
  v_replied uuid := (SELECT sender_id FROM public.messages WHERE id = NEW.reply_to);
  v_no      text := coalesce(left(NEW.body, 140), '📷 Bilde');
  v_en      text := coalesce(left(NEW.body, 140), '📷 Photo');
  v_data    jsonb := jsonb_build_object('screen', 'chat');
  v_ids     uuid[] := ARRAY(
    SELECT p.id FROM public.profiles p
      LEFT JOIN public.chat_reads r ON r.profile_id = p.id
     WHERE p.club_id = NEW.club_id AND p.role = 'athlete' AND p.removed_at IS NULL
       AND p.id <> NEW.sender_id AND NOT coalesce(r.muted, false)
       AND NOT EXISTS (SELECT 1 FROM public.user_blocks b
                        WHERE b.blocker_id = p.id AND b.blocked_id = NEW.sender_id));
BEGIN
  -- One notification each: mentioned first, then replied to, then everyone else.
  PERFORM public.push_to(ARRAY(SELECT x FROM unnest(v_ids) x WHERE x = ANY (NEW.mentions)),
    v_name || ' nevnte deg', v_name || ' mentioned you', v_no, v_en, v_data);
  PERFORM public.push_to(ARRAY(SELECT x FROM unnest(v_ids) x WHERE x = v_replied AND x <> ALL (NEW.mentions)),
    v_name || ' svarte deg', v_name || ' replied to you', v_no, v_en, v_data);
  PERFORM public.push_to(ARRAY(SELECT x FROM unnest(v_ids) x WHERE x IS DISTINCT FROM v_replied AND x <> ALL (NEW.mentions)),
    v_name, v_name, v_no, v_en, v_data);
  RETURN NULL;
END $$;
