-- ════════════════════════════════════════════════════════════════════════════
-- Lounge signup: create a team on the phone, join with its team code.
--
-- handle_new_user gains a path for `team_name` in the signup metadata. Unlike
-- the parked web path (`club_name`, creator = staff), a Lounge team's creator
-- is a PLAYER — role 'athlete' — with the admin flag (is_club_manager) and the
-- fine box (clubs.fine_manager_id). They can hand the fine box over later.
-- Role is still derived from the action, never read from the request.
--
-- The team code is the club's athlete `invite_code`, generated here. The staff
-- code is generated too (it must stay unique across both columns) but nothing
-- in the Lounge shows it.
--
-- team_for_code() lets the signup screen show the team's name as soon as a
-- valid code is typed, before an account exists — hence anon may call it. It
-- returns the name and nothing else.
-- ════════════════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION public.team_for_code(p_code text)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT name FROM public.clubs WHERE invite_code = upper(btrim(p_code)) LIMIT 1
$$;
REVOKE EXECUTE ON FUNCTION public.team_for_code(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.team_for_code(text) TO anon, authenticated;

-- The team code, for showing and sharing inside the app. Every member may see
-- it: sharing it is how a team grows.
CREATE OR REPLACE FUNCTION public.my_team_code()
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT invite_code FROM public.clubs WHERE id = public.user_club_id()
$$;
REVOKE EXECUTE ON FUNCTION public.my_team_code() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_team_code() TO authenticated;

-- A member changes their app language (profiles.language is in the
-- self-update grant already; this is just one call for the app).

CREATE OR REPLACE FUNCTION public.handle_new_user()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_club_id      uuid;
  v_role         text;
  v_is_manager   boolean := false;
  v_is_lounge    boolean := false;
  v_code         varchar(6);
  v_new_code     varchar(6);
  v_staff_code   varchar(6);
  v_club_name    text;
  v_team_name    text;
  v_club_color   text;
  v_sport        text;
  v_ext_team_id  integer;
  v_ext_team_nm  text;
  v_ext_badge    text;
BEGIN
  v_team_name  := nullif(btrim(new.raw_user_meta_data->>'team_name'), '');
  v_club_name  := coalesce(v_team_name, new.raw_user_meta_data->>'club_name');
  v_is_lounge  := v_team_name IS NOT NULL;
  v_club_color := COALESCE(new.raw_user_meta_data->>'primary_color', '#3B82F6');
  v_sport      := COALESCE(NULLIF(new.raw_user_meta_data->>'sport', ''), 'football');

  IF v_sport NOT IN ('football','handball','basketball','icehockey','volleyball','other') THEN
    v_sport := 'other';
  END IF;

  BEGIN
    v_ext_team_id := NULLIF(new.raw_user_meta_data->>'external_team_id', '')::integer;
  EXCEPTION WHEN others THEN
    v_ext_team_id := NULL;
  END;
  v_ext_team_nm := NULLIF(new.raw_user_meta_data->>'external_team_name', '');
  v_ext_badge   := NULLIF(new.raw_user_meta_data->>'external_badge_url', '');

  -- ── Path 1: creating a new team / club. Role and manager status are implied
  --    by the action, never taken from the request.
  IF v_club_name IS NOT NULL AND v_club_name != '' THEN
    LOOP
      v_new_code := substring(upper(replace(gen_random_uuid()::text, '-', '')), 1, 6);
      EXIT WHEN NOT EXISTS (
        SELECT 1 FROM public.clubs
        WHERE invite_code = v_new_code OR staff_invite_code = v_new_code
      );
    END LOOP;

    LOOP
      v_staff_code := substring(upper(replace(gen_random_uuid()::text, '-', '')), 1, 6);
      EXIT WHEN v_staff_code <> v_new_code AND NOT EXISTS (
        SELECT 1 FROM public.clubs
        WHERE invite_code = v_staff_code OR staff_invite_code = v_staff_code
      );
    END LOOP;

    INSERT INTO public.clubs (
      name, invite_code, staff_invite_code, primary_color, sport,
      external_provider, external_team_id, external_team_name, external_badge_url
    )
    VALUES (
      left(v_club_name, 60), v_new_code, v_staff_code, v_club_color, v_sport,
      CASE WHEN v_ext_team_id IS NOT NULL THEN 'sportmonks' END,
      v_ext_team_id,
      v_ext_team_nm,
      v_ext_badge
    )
    RETURNING id INTO v_club_id;

    -- Lounge: the captain is a player who runs the team. Web: staff.
    v_role       := CASE WHEN v_is_lounge THEN 'athlete' ELSE 'staff' END;
    v_is_manager := true;

  -- ── Path 2: joining an existing club. Role follows the code that matched.
  ELSE
    v_code := upper(trim(COALESCE(new.raw_user_meta_data->>'invite_code', '')));

    IF v_code <> '' THEN
      SELECT id, 'athlete' INTO v_club_id, v_role
      FROM public.clubs WHERE invite_code = v_code LIMIT 1;

      IF v_club_id IS NULL THEN
        SELECT id, 'staff' INTO v_club_id, v_role
        FROM public.clubs WHERE staff_invite_code = v_code LIMIT 1;
      END IF;

      IF v_club_id IS NULL THEN
        RAISE EXCEPTION 'Invalid invite code' USING ERRCODE = 'check_violation';
      END IF;
    ELSE
      v_role := 'athlete';
    END IF;
  END IF;

  INSERT INTO public.profiles (id, full_name, role, club_id, language, is_club_manager)
  VALUES (
    new.id,
    left(COALESCE(nullif(btrim(new.raw_user_meta_data->>'full_name'), ''), 'Unknown'), 60),
    v_role,
    v_club_id,
    COALESCE(new.raw_user_meta_data->>'language', 'en'),
    v_is_manager
  )
  ON CONFLICT (id) DO NOTHING;

  -- The captain runs the fine box until they hand it over.
  IF v_is_lounge THEN
    UPDATE public.clubs SET fine_manager_id = new.id WHERE id = v_club_id;
    PERFORM public.seed_lounge_team(v_club_id, new.id, COALESCE(new.raw_user_meta_data->>'language', 'en'));
  END IF;

  RETURN new;
END;
$function$;

-- ── A new Lounge team starts ready to use: an open fine season and a handful
--    of starter fines in the captain's language. Without them "Give a fine"
--    opens onto an empty list. The fine manager edits them later.
CREATE OR REPLACE FUNCTION public.seed_lounge_team(p_club uuid, p_creator uuid, p_lang text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  INSERT INTO public.fine_seasons (club_id) VALUES (p_club);
  INSERT INTO public.fine_rules (club_id, name, amount, kind, color, created_by)
  SELECT p_club, CASE WHEN p_lang = 'no' THEN r.no ELSE r.en END, r.amount, 'manual', r.color, p_creator
  FROM (VALUES
    ('For sent',               'Late',                 50,  '#F76B15'),
    ('Glemt utstyr',           'Forgot kit',           50,  '#FFB224'),
    ('Mobil på møte',          'Phone in a meeting',   50,  '#6E56CF'),
    ('Gult kort for kjeft',    'Yellow for dissent',   100, '#E5484D'),
    ('Bomma på straffe',       'Missed a penalty',     100, '#0090FF'),
    ('Selvmål',                'Own goal',             100, '#12A594')
  ) AS r(no, en, amount, color);
END $$;
REVOKE EXECUTE ON FUNCTION public.seed_lounge_team(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
