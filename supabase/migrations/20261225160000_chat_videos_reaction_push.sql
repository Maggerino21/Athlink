-- Two things for the chat: a notification when somebody reacts to your message,
-- and short videos.
--
-- A video message also carries `image_path`: a still from the video. That is
-- what the thread draws, and all that phones on an older version know about, so
-- to them it is a photo rather than an empty bubble.

-- ── Videos ────────────────────────────────────────────────────────────────────

ALTER TABLE public.messages
  ADD COLUMN IF NOT EXISTS video_path text,
  ADD COLUMN IF NOT EXISTS video_secs integer;

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('chat-videos', 'chat-videos', false, 52428800, ARRAY['video/mp4', 'video/quicktime'])
ON CONFLICT (id) DO NOTHING;

DROP POLICY IF EXISTS "Players upload team chat videos" ON storage.objects;
CREATE POLICY "Players upload team chat videos" ON storage.objects FOR INSERT TO authenticated
WITH CHECK (bucket_id = 'chat-videos' AND public.user_role() = 'athlete'
  AND (storage.foldername(name))[1] = public.user_club_id()::text);

DROP POLICY IF EXISTS "Players see team chat videos" ON storage.objects;
CREATE POLICY "Players see team chat videos" ON storage.objects FOR SELECT TO authenticated
USING (bucket_id = 'chat-videos' AND public.user_role() = 'athlete'
  AND (storage.foldername(name))[1] = public.user_club_id()::text
  AND (owner_id = auth.uid()::text OR EXISTS (
    SELECT 1 FROM public.messages m WHERE m.video_path = objects.name AND m.deleted_at IS NULL)));

CREATE INDEX IF NOT EXISTS messages_video_path ON public.messages (video_path) WHERE video_path IS NOT NULL;

-- New arguments have defaults, so older versions of the app call it as before.
-- Dropped first: two versions side by side would be ambiguous.
DROP FUNCTION public.send_message(text, uuid, text, integer, integer, uuid, uuid[]);
CREATE FUNCTION public.send_message(
  p_body text, p_client_id uuid, p_image_path text DEFAULT NULL, p_image_w integer DEFAULT NULL,
  p_image_h integer DEFAULT NULL, p_reply_to uuid DEFAULT NULL, p_mentions uuid[] DEFAULT NULL,
  p_video_path text DEFAULT NULL, p_video_secs integer DEFAULT NULL)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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

  IF p_video_path IS NOT NULL AND (p_image_path IS NULL OR NOT EXISTS (
    SELECT 1 FROM storage.objects o
    WHERE o.bucket_id = 'chat-videos' AND o.name = p_video_path
      AND o.owner_id = auth.uid()::text
      AND (storage.foldername(o.name))[1] = v_club::text
  )) THEN
    RAISE EXCEPTION 'Video not found';
  END IF;

  INSERT INTO public.messages (club_id, sender_id, body, client_id, image_path, image_w, image_h,
                               video_path, video_secs, reply_to, mentions)
  VALUES (v_club, auth.uid(), v_body, p_client_id, p_image_path,
          CASE WHEN p_image_path IS NOT NULL THEN p_image_w END,
          CASE WHEN p_image_path IS NOT NULL THEN p_image_h END,
          p_video_path,
          CASE WHEN p_video_path IS NOT NULL THEN p_video_secs END,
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
END $function$;
REVOKE ALL ON FUNCTION public.send_message(text, uuid, text, integer, integer, uuid, uuid[], text, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.send_message(text, uuid, text, integer, integer, uuid, uuid[], text, integer) TO authenticated;

-- Four functions each need one line about videos. Patched in place; stops if one
-- no longer looks the way this expects.
DO $patch$
DECLARE
  x record; d text; n text;
BEGIN
  FOR x IN SELECT * FROM (VALUES
    ('public.delete_message(uuid)',
     'image_h = NULL,', 'image_h = NULL, video_path = NULL, video_secs = NULL,'),
    ('public.delete_account_data(uuid)',
     'image_h = NULL,', 'image_h = NULL, video_path = NULL, video_secs = NULL,'),
    ('public.broadcast_message()',
     '''mentions'', to_jsonb(NEW.mentions),', '''video_path'', NEW.video_path, ''video_secs'', NEW.video_secs, ''mentions'', to_jsonb(NEW.mentions),'),
    ('public.broadcast_message()',
     '''image_path'', o.image_path, ''deleted_at''', '''image_path'', o.image_path, ''video_path'', o.video_path, ''deleted_at'''),
    ('public.push_on_message()',
     '''📷 Bilde'')', 'CASE WHEN NEW.video_path IS NULL THEN ''📷 Bilde'' ELSE ''🎥 Video'' END)'),
    ('public.push_on_message()',
     '''📷 Photo'')', 'CASE WHEN NEW.video_path IS NULL THEN ''📷 Photo'' ELSE ''🎥 Video'' END)')
  ) AS v(fn, a, b) LOOP
    d := pg_get_functiondef(x.fn::regprocedure);
    n := replace(d, x.a, x.b);
    IF n = d THEN RAISE EXCEPTION '% has changed; patch it by hand', x.fn; END IF;
    EXECUTE n;
  END LOOP;
END $patch$;

CREATE OR REPLACE FUNCTION public.account_video_paths(p_user uuid)
RETURNS SETOF text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT name FROM storage.objects WHERE bucket_id = 'chat-videos' AND owner_id = p_user::text
$$;
REVOKE ALL ON FUNCTION public.account_video_paths(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.account_video_paths(uuid) TO service_role;

-- ── "Emil reacted ❤️" ─────────────────────────────────────────────────────────

/**
 * Tells whoever wrote the message. Only a new reaction, not a swapped emoji, and
 * like every chat notification it respects mute and blocking.
 */
CREATE OR REPLACE FUNCTION public.push_on_reaction()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  m      public.messages;
  v_name text := (SELECT full_name FROM public.profiles WHERE id = NEW.profile_id);
BEGIN
  SELECT * INTO m FROM public.messages WHERE id = NEW.message_id;
  IF m.sender_id IS NULL OR m.sender_id = NEW.profile_id
     OR EXISTS (SELECT 1 FROM public.chat_reads WHERE profile_id = m.sender_id AND muted)
     OR EXISTS (SELECT 1 FROM public.user_blocks WHERE blocker_id = m.sender_id AND blocked_id = NEW.profile_id)
  THEN RETURN NULL; END IF;

  PERFORM public.push_to(ARRAY[m.sender_id],
    v_name || ' reagerte ' || NEW.emoji, v_name || ' reacted ' || NEW.emoji,
    coalesce(left(m.body, 140), CASE WHEN m.video_path IS NULL THEN '📷 Bilde' ELSE '🎥 Video' END),
    coalesce(left(m.body, 140), CASE WHEN m.video_path IS NULL THEN '📷 Photo' ELSE '🎥 Video' END),
    jsonb_build_object('screen', 'chat'));
  RETURN NULL;
END $function$;
REVOKE ALL ON FUNCTION public.push_on_reaction() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS push_on_reaction ON public.message_reactions;
CREATE TRIGGER push_on_reaction AFTER INSERT ON public.message_reactions
  FOR EACH ROW EXECUTE FUNCTION public.push_on_reaction();
