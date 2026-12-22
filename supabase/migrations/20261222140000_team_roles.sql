-- ════════════════════════════════════════════════════════════════════════════
-- Team roles from the phone.
--
-- The team admin (a player with is_club_manager) can make teammates admin, take
-- it back, and choose the botsjef. Until now only staff could do any of it, and
-- a Lounge team has no staff.
-- ════════════════════════════════════════════════════════════════════════════

-- user_is_club_manager() answers for staff only (it guards the parked web
-- dashboard), so players get their own check.
CREATE OR REPLACE FUNCTION public.is_team_admin()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (SELECT 1 FROM public.profiles
    WHERE id = auth.uid() AND role = 'athlete' AND is_club_manager
      AND club_id IS NOT NULL AND removed_at IS NULL)
$$;

CREATE OR REPLACE FUNCTION public.set_team_admin(p_profile_id uuid, p_value boolean)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_club uuid := public.user_club_id();
  v_team text;
  v_was  boolean;
BEGIN
  -- One role change at a time per team: two admins removing each other in the
  -- same moment must not leave nobody. Locked before the caller is checked, so
  -- the second one is judged on what the first one did.
  SELECT name INTO v_team FROM public.clubs WHERE id = v_club FOR UPDATE;

  IF p_value IS NULL OR NOT public.is_team_admin() THEN
    RAISE EXCEPTION 'Only a team admin can do this';
  END IF;

  SELECT coalesce(is_club_manager, false) INTO v_was FROM public.profiles
   WHERE id = p_profile_id AND club_id = v_club AND role = 'athlete' AND removed_at IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'That player is not on your team'; END IF;
  IF v_was = p_value THEN RETURN; END IF;

  IF NOT p_value AND NOT EXISTS (
    SELECT 1 FROM public.profiles
     WHERE club_id = v_club AND role = 'athlete' AND is_club_manager
       AND removed_at IS NULL AND id <> p_profile_id
  ) THEN
    RAISE EXCEPTION 'The team needs at least one admin';
  END IF;

  UPDATE public.profiles SET is_club_manager = p_value WHERE id = p_profile_id;

  IF p_value THEN
    PERFORM public.push_to(ARRAY[p_profile_id],
      'Du er nå admin', 'You''re now an admin', v_team, v_team, '{}'::jsonb);
  END IF;
END $$;

-- As before, plus the team admin. A new botsjef also starts without a Vipps
-- number: the old one is somebody else's phone, and players would keep paying it.
CREATE OR REPLACE FUNCTION public.set_fine_manager(p_profile_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_club    uuid := public.user_club_id();
  v_current uuid;
  v_team    text;
BEGIN
  SELECT fine_manager_id, name INTO v_current, v_team
  FROM public.clubs WHERE id = v_club FOR UPDATE;

  IF v_club IS NULL OR NOT (
    public.user_role() = 'staff' OR public.is_team_admin() OR coalesce(v_current = auth.uid(), false)
  ) THEN
    RAISE EXCEPTION 'Only a team admin or the current botsjef can choose the botsjef';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.profiles
    WHERE id = p_profile_id AND club_id = v_club AND role = 'athlete' AND removed_at IS NULL
  ) THEN
    RAISE EXCEPTION 'The botsjef has to be a player on your team';
  END IF;

  IF v_current IS NOT DISTINCT FROM p_profile_id THEN RETURN; END IF;

  UPDATE public.clubs SET fine_manager_id = p_profile_id, fine_vipps_number = NULL WHERE id = v_club;

  IF p_profile_id <> auth.uid() THEN
    PERFORM public.push_to(ARRAY[p_profile_id],
      'Du er ny botsjef', 'You run the fine box now',
      'Legg inn Vipps-nummeret ditt, så laget vet hvor de skal betale.',
      'Add your Vipps number so the team knows where to pay.',
      jsonb_build_object('screen', 'fines'));
  END IF;
END $$;

REVOKE ALL ON FUNCTION public.is_team_admin(), public.set_team_admin(uuid, boolean),
  public.set_fine_manager(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_team_admin(), public.set_team_admin(uuid, boolean),
  public.set_fine_manager(uuid) TO authenticated;
