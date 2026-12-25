-- A player's squad number: optional at sign-up, changed later from the profile
-- menu. Staff never get one. Anything that is not one or two digits is ignored
-- rather than refused, so a bad number can never stop somebody signing up.
--
-- Patches `handle_new_user` in place instead of repeating all of it, and stops
-- if the function no longer looks the way this expects.
DO $patch$
DECLARE d text := pg_get_functiondef('public.handle_new_user'::regproc); n text;
BEGIN
  n := replace(d, 'language, is_club_manager)', 'language, is_club_manager, squad_number)');
  n := replace(n, E'    v_is_manager\n  )', E'    v_is_manager,\n    CASE WHEN v_role = ''athlete'' AND new.raw_user_meta_data->>''squad_number'' ~ ''^[0-9]{1,2}$''\n         THEN (new.raw_user_meta_data->>''squad_number'')::smallint END\n  )');
  IF length(n) < length(d) + 150 THEN RAISE EXCEPTION 'handle_new_user has changed; patch it by hand'; END IF;
  EXECUTE n;
END $patch$;

-- Own row only (RLS). Not a privileged column.
GRANT UPDATE (squad_number) ON public.profiles TO authenticated;
