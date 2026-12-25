-- A fine can be paid in something other than kr: cakes, push-ups, shots.
--
-- `unit` NULL means kr, and `amount` keeps meaning kr. Anything else has its own
-- word in `unit`, the number in `quantity`, and **amount = 0**. That zero is
-- what keeps every sum of `amount` (the pot, debts, the leaderboard, milestone
-- fines, and phones still on an older version) about money and nothing else.
--
-- Money is settled by payments. The rest is settled one fine at a time, by the
-- botsjef marking it done (`set_fine_done`).

ALTER TABLE public.fine_rules
  ADD COLUMN IF NOT EXISTS unit text,
  ADD COLUMN IF NOT EXISTS quantity integer;
ALTER TABLE public.fine_rules DROP CONSTRAINT IF EXISTS fine_rules_amount_check;
ALTER TABLE public.fine_rules ADD CONSTRAINT fine_rules_amount_check CHECK (
  (unit IS NULL AND quantity IS NULL AND amount > 0)
  OR (unit IS NOT NULL AND length(unit) BETWEEN 1 AND 16
      AND quantity IS NOT NULL AND quantity BETWEEN 1 AND 100000
      AND amount = 0 AND kind = 'manual')
);

ALTER TABLE public.fines
  ADD COLUMN IF NOT EXISTS unit text,
  ADD COLUMN IF NOT EXISTS quantity integer,
  ADD COLUMN IF NOT EXISTS done_at timestamptz,
  ADD COLUMN IF NOT EXISTS done_by uuid REFERENCES public.profiles(id);
ALTER TABLE public.fines DROP CONSTRAINT IF EXISTS fines_amount_check;
ALTER TABLE public.fines ADD CONSTRAINT fines_amount_check CHECK (
  (unit IS NULL AND quantity IS NULL AND amount > 0 AND done_at IS NULL)
  OR (unit IS NOT NULL AND quantity IS NOT NULL AND quantity > 0 AND amount = 0)
);

-- The word is free text, so it goes through the word filter like the name does.
DROP TRIGGER IF EXISTS filter_words ON public.fine_rules;
CREATE TRIGGER filter_words BEFORE INSERT OR UPDATE OF name, unit ON public.fine_rules
  FOR EACH ROW EXECUTE FUNCTION public.filter_words('name', 'unit');

/**
 * Keeps the two kinds apart whatever the phone sends. Runs after `filter_words`
 * (triggers fire in name order).
 */
CREATE OR REPLACE FUNCTION public.normalise_fine_unit()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_known text;
BEGIN
  -- An older version of the app changes the amount and knows nothing about
  -- units: the fine it saves is in kr, as its screen said.
  IF TG_OP = 'UPDATE' AND OLD.unit IS NOT NULL AND NEW.amount > 0
     AND NEW.unit IS NOT DISTINCT FROM OLD.unit THEN
    NEW.unit := NULL;
  END IF;

  NEW.unit := nullif(btrim(regexp_replace(NEW.unit, '\s+', ' ', 'g')), '');

  IF lower(NEW.unit) IN ('kr', 'kr.', 'nok', 'krone', 'kroner') THEN
    NEW.amount := NEW.quantity;
    NEW.unit := NULL;
  END IF;

  IF NEW.unit IS NULL THEN
    NEW.quantity := NULL;
    RETURN NEW;
  END IF;

  -- "shots" and "Shots" are one thing in a team: the first spelling wins.
  SELECT unit INTO v_known FROM public.fine_rules
  WHERE club_id = NEW.club_id AND lower(unit) = lower(NEW.unit) AND id <> NEW.id
  ORDER BY created_at LIMIT 1;
  NEW.unit := coalesce(v_known, NEW.unit);
  NEW.amount := 0;
  RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION public.normalise_fine_unit() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS normalise_unit ON public.fine_rules;
CREATE TRIGGER normalise_unit BEFORE INSERT OR UPDATE OF amount, unit, quantity ON public.fine_rules
  FOR EACH ROW EXECUTE FUNCTION public.normalise_fine_unit();

-- Same as before, plus the two new columns copied onto the fine.
CREATE OR REPLACE FUNCTION public.give_fine(p_rule_id uuid, p_athlete_ids uuid[], p_note text DEFAULT NULL::text)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_club   uuid := public.user_club_id();
  v_rule   public.fine_rules%ROWTYPE;
  v_season uuid;
  v_count  integer;
BEGIN
  IF NOT public.is_fine_manager() THEN
    RAISE EXCEPTION 'Only the bøtesjef can give fines';
  END IF;

  SELECT * INTO v_rule FROM public.fine_rules
  WHERE id = p_rule_id AND club_id = v_club AND active AND kind = 'manual';
  IF NOT FOUND THEN RAISE EXCEPTION 'That fine does not exist'; END IF;

  IF coalesce(array_length(p_athlete_ids, 1), 0) = 0 THEN
    RAISE EXCEPTION 'Pick at least one player';
  END IF;

  v_season := public.fine_open_season(v_club);

  INSERT INTO public.fines (club_id, season_id, rule_id, athlete_id, name, amount, unit, quantity, note, issued_by)
  SELECT v_club, v_season, v_rule.id, p.id, v_rule.name, v_rule.amount, v_rule.unit, v_rule.quantity,
         nullif(btrim(p_note), ''), auth.uid()
  FROM public.profiles p
  WHERE p.id = ANY (p_athlete_ids) AND p.club_id = v_club AND p.role = 'athlete' AND p.removed_at IS NULL;
  GET DIAGNOSTICS v_count = ROW_COUNT;

  -- Milestones fire straight away rather than waiting for the nightly job.
  PERFORM public.apply_milestone_fines(v_club);
  RETURN v_count;
END $function$;

/** The botsjef: this one is done (or not after all). Never for kr, which is paid. */
CREATE OR REPLACE FUNCTION public.set_fine_done(p_fine_id uuid, p_done boolean)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF NOT public.is_fine_manager() THEN
    RAISE EXCEPTION 'Only the bøtesjef can mark a fine as done';
  END IF;
  UPDATE public.fines
     SET done_at = CASE WHEN p_done THEN coalesce(done_at, now()) END,
         done_by = CASE WHEN p_done THEN coalesce(done_by, auth.uid()) END
   WHERE id = p_fine_id AND club_id = public.user_club_id() AND unit IS NOT NULL AND voided_at IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'That fine cannot be marked as done'; END IF;
END $function$;
REVOKE ALL ON FUNCTION public.set_fine_done(uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_fine_done(uuid, boolean) TO authenticated;

CREATE OR REPLACE FUNCTION public.push_on_fine()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_what text := NEW.name || ' · ' || coalesce(NEW.quantity || ' ' || NEW.unit, NEW.amount || ' kr');
BEGIN
  IF NEW.issued_by IS NOT NULL THEN
    PERFORM public.push_to(ARRAY[NEW.athlete_id],
      'Du har fått en bot', 'You got a fine', v_what, v_what,
      jsonb_build_object('screen', 'fines'));
  END IF;
  RETURN NULL;
END $function$;
