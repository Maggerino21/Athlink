-- Removing someone else's chat message: the team admin only (decided 2026-12-14).
--
-- Until now the botsjef could too. Magne wants fines and moderation kept apart:
-- the fine manager runs the box, the team admin (is_club_manager) looks after
-- the chat. Everyone can still remove their own messages.

CREATE OR REPLACE FUNCTION public.delete_message(p_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_ok boolean;
BEGIN
  SELECT m.sender_id = auth.uid()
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
