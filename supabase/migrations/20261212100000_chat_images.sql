-- ════════════════════════════════════════════════════════════════════════════
-- Photos in the team chat.
--
-- Files live in the private `chat-images` bucket at `{club_id}/{uuid}.jpg`.
-- The phone shrinks them (~1600 px, JPEG) before upload; the bucket refuses
-- anything else or over 5 MB. Never use server-side image transformation.
--
-- Who can open a photo: players of that team, and only while a live message
-- points at it — so removing the message makes the photo unreachable too. The
-- uploader can also read their own file in the moment between upload and send.
-- Clients cannot update or delete files.
-- ════════════════════════════════════════════════════════════════════════════

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('chat-images', 'chat-images', false, 5242880, ARRAY['image/jpeg'])
ON CONFLICT (id) DO UPDATE
  SET public = false, file_size_limit = 5242880, allowed_mime_types = ARRAY['image/jpeg'];

ALTER TABLE public.messages
  ADD COLUMN IF NOT EXISTS image_path text,
  ADD COLUMN IF NOT EXISTS image_w integer,
  ADD COLUMN IF NOT EXISTS image_h integer;

DROP POLICY IF EXISTS "Players upload team chat photos" ON storage.objects;
CREATE POLICY "Players upload team chat photos" ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'chat-images'
    AND public.user_role() = 'athlete'
    AND (storage.foldername(name))[1] = public.user_club_id()::text
  );

DROP POLICY IF EXISTS "Players see team chat photos" ON storage.objects;
CREATE POLICY "Players see team chat photos" ON storage.objects
  FOR SELECT TO authenticated
  USING (
    bucket_id = 'chat-images'
    AND public.user_role() = 'athlete'
    AND (storage.foldername(name))[1] = public.user_club_id()::text
    AND (
      owner_id = auth.uid()::text
      OR EXISTS (SELECT 1 FROM public.messages m
                 WHERE m.image_path = storage.objects.name AND m.deleted_at IS NULL)
    )
  );

-- send_message gains an optional photo. A photo message may have no text.
DROP FUNCTION IF EXISTS public.send_message(text, uuid);
CREATE OR REPLACE FUNCTION public.send_message(
  p_body text, p_client_id uuid,
  p_image_path text DEFAULT NULL, p_image_w integer DEFAULT NULL, p_image_h integer DEFAULT NULL)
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

  -- The photo must be one this player uploaded into their own team's folder.
  IF p_image_path IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM storage.objects o
    WHERE o.bucket_id = 'chat-images' AND o.name = p_image_path
      AND o.owner_id = auth.uid()::text
      AND (storage.foldername(o.name))[1] = v_club::text
  ) THEN
    RAISE EXCEPTION 'Photo not found';
  END IF;

  INSERT INTO public.messages (club_id, sender_id, body, client_id, image_path, image_w, image_h)
  VALUES (v_club, auth.uid(), v_body, p_client_id, p_image_path,
          CASE WHEN p_image_path IS NOT NULL THEN p_image_w END,
          CASE WHEN p_image_path IS NOT NULL THEN p_image_h END)
  ON CONFLICT (client_id) DO NOTHING
  RETURNING id INTO v_id;
  IF v_id IS NULL THEN
    SELECT id INTO v_id FROM public.messages WHERE client_id = p_client_id AND sender_id = auth.uid();
  END IF;

  INSERT INTO public.chat_reads (profile_id, last_read_at) VALUES (auth.uid(), now())
  ON CONFLICT (profile_id) DO UPDATE SET last_read_at = now();
  RETURN v_id;
END $$;
REVOKE EXECUTE ON FUNCTION public.send_message(text, uuid, text, integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.send_message(text, uuid, text, integer, integer) TO authenticated;

-- Removing a message removes its photo from view as well (see the policy).
CREATE OR REPLACE FUNCTION public.delete_message(p_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_ok boolean;
BEGIN
  SELECT m.sender_id = auth.uid()
      OR public.is_fine_manager()
      OR EXISTS (SELECT 1 FROM public.profiles WHERE id = auth.uid() AND is_club_manager AND removed_at IS NULL)
  INTO v_ok
  FROM public.messages m
  WHERE m.id = p_id AND m.club_id = public.user_club_id() AND m.deleted_at IS NULL;
  IF NOT coalesce(v_ok, false) THEN RAISE EXCEPTION 'You cannot remove this message'; END IF;
  UPDATE public.messages
     SET body = NULL, image_path = NULL, image_w = NULL, image_h = NULL,
         deleted_at = now(), deleted_by = auth.uid()
   WHERE id = p_id;
END $$;

CREATE OR REPLACE FUNCTION public.broadcast_message() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM realtime.send(
    jsonb_build_object(
      'id', NEW.id, 'client_id', NEW.client_id, 'sender_id', NEW.sender_id,
      'body', NEW.body, 'created_at', NEW.created_at, 'deleted_at', NEW.deleted_at,
      'image_path', NEW.image_path, 'image_w', NEW.image_w, 'image_h', NEW.image_h),
    CASE WHEN TG_OP = 'INSERT' THEN 'message' ELSE 'update' END,
    'chat:' || NEW.club_id::text,
    true);
  RETURN NULL;
END $$;

CREATE OR REPLACE FUNCTION public.push_on_message() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_name text := (SELECT full_name FROM public.profiles WHERE id = NEW.sender_id);
BEGIN
  PERFORM public.push_to(
    ARRAY(SELECT p.id FROM public.profiles p
          LEFT JOIN public.chat_reads r ON r.profile_id = p.id
          WHERE p.club_id = NEW.club_id AND p.role = 'athlete' AND p.removed_at IS NULL
            AND p.id <> NEW.sender_id AND NOT coalesce(r.muted, false)),
    v_name, v_name,
    coalesce(left(NEW.body, 140), '📷 Bilde'), coalesce(left(NEW.body, 140), '📷 Photo'),
    jsonb_build_object('screen', 'chat'));
  RETURN NULL;
END $$;
