-- ════════════════════════════════════════════════════════════════════════════
-- Paying fines by hand, until Stripe/Vipps payments exist.
--
-- Vipps has no link that opens a payment to a private person with the amount
-- filled in (researched and tested 2026-12-11). So the player pays the fine
-- manager in Vipps themselves, then taps "I've paid". That files a CLAIM; the
-- fine manager confirms it, and only then does it become a fine_payments row.
-- A claim is never money on its own, so the pot and "you owe" stay honest.
-- ════════════════════════════════════════════════════════════════════════════

-- The fine manager's Vipps number, so players know where to send the money.
-- Lives on the club like fine_manager_id. Readable by members (it is shown to
-- them); written only through set_fine_vipps_number.
ALTER TABLE public.clubs ADD COLUMN fine_vipps_number text
  CHECK (fine_vipps_number ~ '^[0-9]{8}$');
GRANT SELECT (fine_vipps_number) ON public.clubs TO authenticated;

CREATE TABLE public.fine_payment_claims (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  club_id      uuid NOT NULL REFERENCES public.clubs(id) ON DELETE CASCADE,
  athlete_id   uuid NOT NULL REFERENCES public.profiles(id),
  amount       integer NOT NULL CHECK (amount > 0),
  status       text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'confirmed', 'rejected')),
  created_at   timestamptz NOT NULL DEFAULT now(),
  resolved_at  timestamptz,
  resolved_by  uuid REFERENCES public.profiles(id),
  payment_id   uuid REFERENCES public.fine_payments(id)
);
-- One open claim per player: a second "I've paid" replaces nothing and stacks
-- nothing; the player waits for the first to be answered.
CREATE UNIQUE INDEX fine_payment_claims_one_pending
  ON public.fine_payment_claims (athlete_id) WHERE status = 'pending';
CREATE INDEX fine_payment_claims_club ON public.fine_payment_claims (club_id, status);

ALTER TABLE public.fine_payment_claims ENABLE ROW LEVEL SECURITY;

-- Your own claims, or every claim in the club if you are the fine manager.
-- No direct writes: everything goes through the functions below.
CREATE POLICY "Players read claims" ON public.fine_payment_claims
  FOR SELECT USING (
    club_id = public.user_club_id() AND public.user_role() = 'athlete'
    AND (athlete_id = auth.uid() OR public.is_fine_manager())
  );

-- The fine manager sets where players send money. Eight digits, Norwegian.
CREATE OR REPLACE FUNCTION public.set_fine_vipps_number(p_number text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_clean text := regexp_replace(coalesce(p_number, ''), '[^0-9]', '', 'g');
BEGIN
  IF NOT public.is_fine_manager() THEN
    RAISE EXCEPTION 'Only the botsjef can set the Vipps number';
  END IF;
  -- Accept "+47 912 34 567" as well as "91234567".
  IF length(v_clean) = 10 AND left(v_clean, 2) = '47' THEN v_clean := substr(v_clean, 3); END IF;
  IF v_clean = '' THEN v_clean := NULL;
  ELSIF v_clean !~ '^[0-9]{8}$' THEN
    RAISE EXCEPTION 'A Norwegian number has 8 digits';
  END IF;
  UPDATE public.clubs SET fine_vipps_number = v_clean WHERE id = public.user_club_id();
END $$;

-- "I've paid": the player files a claim for what they sent.
CREATE OR REPLACE FUNCTION public.claim_fine_payment(p_amount integer)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_club uuid := public.user_club_id();
  v_id   uuid;
BEGIN
  IF v_club IS NULL OR public.user_role() <> 'athlete' THEN
    RAISE EXCEPTION 'Only players can pay fines';
  END IF;
  IF p_amount IS NULL OR p_amount <= 0 THEN
    RAISE EXCEPTION 'The amount has to be more than 0';
  END IF;
  IF EXISTS (SELECT 1 FROM public.fine_payment_claims WHERE athlete_id = auth.uid() AND status = 'pending') THEN
    RAISE EXCEPTION 'You already have a payment waiting to be confirmed';
  END IF;

  INSERT INTO public.fine_payment_claims (club_id, athlete_id, amount)
  VALUES (v_club, auth.uid(), p_amount)
  RETURNING id INTO v_id;
  RETURN v_id;
END $$;

-- The player takes it back, e.g. tapped by mistake. Only while still pending.
CREATE OR REPLACE FUNCTION public.cancel_fine_payment_claim(p_claim_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  DELETE FROM public.fine_payment_claims
  WHERE id = p_claim_id AND athlete_id = auth.uid() AND status = 'pending';
END $$;

-- The fine manager answers: received it, or didn't. Confirming records the
-- payment exactly as record_fine_payment would.
CREATE OR REPLACE FUNCTION public.resolve_fine_payment_claim(p_claim_id uuid, p_received boolean)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_club  uuid := public.user_club_id();
  v_claim public.fine_payment_claims%ROWTYPE;
  v_pay   uuid;
BEGIN
  IF NOT public.is_fine_manager() THEN
    RAISE EXCEPTION 'Only the botsjef can confirm payments';
  END IF;

  SELECT * INTO v_claim FROM public.fine_payment_claims
  WHERE id = p_claim_id AND club_id = v_club AND status = 'pending'
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'That payment has already been answered'; END IF;

  IF p_received THEN
    INSERT INTO public.fine_payments (club_id, season_id, athlete_id, amount, recorded_by)
    VALUES (v_club, public.fine_open_season(v_club), v_claim.athlete_id, v_claim.amount, auth.uid())
    RETURNING id INTO v_pay;
  END IF;

  UPDATE public.fine_payment_claims
  SET status = CASE WHEN p_received THEN 'confirmed' ELSE 'rejected' END,
      resolved_at = now(), resolved_by = auth.uid(), payment_id = v_pay
  WHERE id = p_claim_id;
END $$;

REVOKE EXECUTE ON FUNCTION public.set_fine_vipps_number(text) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.claim_fine_payment(integer) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.cancel_fine_payment_claim(uuid) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.resolve_fine_payment_claim(uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_fine_vipps_number(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.claim_fine_payment(integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.cancel_fine_payment_claim(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.resolve_fine_payment_claim(uuid, boolean) TO authenticated;
