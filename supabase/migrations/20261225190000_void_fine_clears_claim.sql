-- Removing a fine also takes back a waiting "I've paid" once the player owes
-- nothing: there is no fine left for it to pay. If they still owe something the
-- claim stays as they wrote it, since it says what they sent. No notification.

CREATE OR REPLACE FUNCTION public.void_fine(p_fine_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_player uuid;
BEGIN
  IF NOT public.is_fine_manager() THEN
    RAISE EXCEPTION 'Only the bøtesjef can remove fines';
  END IF;
  UPDATE public.fines SET voided_at = now(), voided_by = auth.uid()
  WHERE id = p_fine_id AND club_id = public.user_club_id() AND voided_at IS NULL
  RETURNING athlete_id INTO v_player;
  IF v_player IS NULL THEN RETURN; END IF;

  DELETE FROM public.fine_payment_claims
  WHERE athlete_id = v_player AND club_id = public.user_club_id() AND status = 'pending'
    AND (SELECT coalesce(sum(amount), 0) FROM public.fines WHERE athlete_id = v_player AND voided_at IS NULL)
     <= (SELECT coalesce(sum(amount), 0) FROM public.fine_payments WHERE athlete_id = v_player);
END $$;

-- Claims already left behind by a removed fine.
DELETE FROM public.fine_payment_claims c
WHERE c.status = 'pending'
  AND EXISTS (SELECT 1 FROM public.fines f WHERE f.athlete_id = c.athlete_id AND f.voided_at > c.created_at)
  AND (SELECT coalesce(sum(amount), 0) FROM public.fines f WHERE f.athlete_id = c.athlete_id AND f.voided_at IS NULL)
   <= (SELECT coalesce(sum(amount), 0) FROM public.fine_payments y WHERE y.athlete_id = c.athlete_id);
