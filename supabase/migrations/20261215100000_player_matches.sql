-- Players add, edit and remove matches from the phone (2026-12-15).
--
-- Anyone on the team may, by Magne's decision: a squad's fixtures are common
-- knowledge, and the cup team has no staff to type them in. Writes still go
-- through SECURITY DEFINER functions, as every player write does — players get
-- no INSERT/UPDATE/DELETE on `matches` itself. Built on user_club_id(), so a
-- removed member can do nothing.
--
-- Provider fixtures (source = 'api') keep their owners: opponent, kick-off and
-- home/away belong to the sync and are left alone here; only the club-owned
-- fields change. Removing one suppresses it, since the sync would recreate a
-- deleted row (same rule as delete_calendar_item). So is a match that has staff
-- feedback on it, which a DELETE would take with it.

CREATE OR REPLACE FUNCTION public.save_match(
  p_id            uuid,
  p_opponent      text,
  p_match_date    timestamptz,
  p_is_home       boolean,
  p_location      text DEFAULT NULL,
  p_meet_time     timestamptz DEFAULT NULL,
  p_meet_location text DEFAULT NULL,
  p_notes         text DEFAULT NULL
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_club   uuid := public.user_club_id();
  v_source text;
  v_id     uuid;
  v_opp    text := nullif(btrim(coalesce(p_opponent, '')), '');
BEGIN
  IF v_club IS NULL THEN RAISE EXCEPTION 'You are not on a team'; END IF;

  IF p_id IS NULL THEN
    IF v_opp IS NULL OR p_match_date IS NULL THEN
      RAISE EXCEPTION 'A match needs an opponent and a kick-off';
    END IF;
    INSERT INTO public.matches (club_id, opponent, match_date, is_home, location,
                                meet_time, meet_location, notes, source, created_by)
    VALUES (v_club, left(v_opp, 80), p_match_date, coalesce(p_is_home, true),
            nullif(btrim(coalesce(p_location, '')), ''), p_meet_time,
            nullif(btrim(coalesce(p_meet_location, '')), ''),
            nullif(btrim(coalesce(p_notes, '')), ''), 'manual', auth.uid())
    RETURNING id INTO v_id;
    RETURN v_id;
  END IF;

  SELECT source INTO v_source FROM public.matches
   WHERE id = p_id AND club_id = v_club AND suppressed_at IS NULL;
  IF v_source IS NULL THEN RAISE EXCEPTION 'That match is not on your team'; END IF;

  IF v_source = 'manual' THEN
    IF v_opp IS NULL OR p_match_date IS NULL THEN
      RAISE EXCEPTION 'A match needs an opponent and a kick-off';
    END IF;
    UPDATE public.matches
       SET opponent = left(v_opp, 80), match_date = p_match_date,
           is_home = coalesce(p_is_home, is_home),
           location = nullif(btrim(coalesce(p_location, '')), '')
     WHERE id = p_id;
  END IF;

  -- Club-owned, whatever the source.
  UPDATE public.matches
     SET meet_time = p_meet_time,
         meet_location = nullif(btrim(coalesce(p_meet_location, '')), ''),
         notes = nullif(btrim(coalesce(p_notes, '')), ''),
         updated_at = now()
   WHERE id = p_id;
  RETURN p_id;
END $$;

CREATE OR REPLACE FUNCTION public.remove_match(p_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_club   uuid := public.user_club_id();
  v_source text;
BEGIN
  IF v_club IS NULL THEN RAISE EXCEPTION 'You are not on a team'; END IF;
  SELECT source INTO v_source FROM public.matches
   WHERE id = p_id AND club_id = v_club AND suppressed_at IS NULL;
  IF v_source IS NULL THEN RAISE EXCEPTION 'That match is not on your team'; END IF;

  -- A DELETE cascades to match_feedback (the parked staff feature), so a match
  -- with feedback on it is hidden instead, and the coach's words survive.
  IF v_source = 'manual'
     AND NOT EXISTS (SELECT 1 FROM public.match_feedback WHERE match_id = p_id) THEN
    DELETE FROM public.matches WHERE id = p_id;
  ELSE
    UPDATE public.matches SET suppressed_at = now() WHERE id = p_id;
  END IF;
END $$;

REVOKE ALL ON FUNCTION public.save_match(uuid, text, timestamptz, boolean, text, timestamptz, text, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.remove_match(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_match(uuid, text, timestamptz, boolean, text, timestamptz, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.remove_match(uuid) TO authenticated;
