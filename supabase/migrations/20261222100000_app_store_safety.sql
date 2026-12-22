-- What the App Store asks of an app with accounts and a chat (2026-12-22):
--   * delete your account from inside the app            (guideline 5.1.1(v))
--   * report content, block a person, filter bad words   (guideline 1.2)
-- Plus one bug found on the way: signing up in de/es/fr failed outright.

-- ── Languages ───────────────────────────────────────────────────────────────
-- The app has five; this check still allowed two, so handle_new_user raised
-- and the whole signup was aborted.
ALTER TABLE public.profiles DROP CONSTRAINT profiles_language_check;
ALTER TABLE public.profiles ADD CONSTRAINT profiles_language_check
  CHECK (language IN ('en', 'no', 'de', 'es', 'fr'));

-- ── Who runs the service ────────────────────────────────────────────────────
-- Told about every report and block, in every team. Rows are added by hand.
CREATE TABLE public.app_operators (
  profile_id uuid PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE
);
ALTER TABLE public.app_operators ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_operators FROM anon, authenticated;

-- ── Reports ─────────────────────────────────────────────────────────────────
-- The words are copied, so removing the message does not remove the evidence.
CREATE TABLE public.content_reports (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  club_id       uuid NOT NULL REFERENCES public.clubs(id) ON DELETE CASCADE,
  reporter_id   uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  reported_id   uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  kind          text NOT NULL CHECK (kind IN ('message', 'poll')),
  -- No foreign key: the report outlives what it is about.
  target_id     uuid NOT NULL,
  body          text,
  image_path    text,
  created_at    timestamptz NOT NULL DEFAULT now(),
  resolved_at   timestamptz,
  UNIQUE (reporter_id, target_id)
);
ALTER TABLE public.content_reports ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.content_reports FROM anon, authenticated;
GRANT SELECT ON public.content_reports TO authenticated;
CREATE POLICY "You see your own reports" ON public.content_reports
  FOR SELECT TO authenticated USING (reporter_id = auth.uid());

-- ── Blocks ──────────────────────────────────────────────────────────────────
CREATE TABLE public.user_blocks (
  blocker_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  blocked_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (blocker_id, blocked_id),
  CHECK (blocker_id <> blocked_id)
);
ALTER TABLE public.user_blocks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.user_blocks FROM anon, authenticated;
GRANT SELECT ON public.user_blocks TO authenticated;
CREATE POLICY "You see who you blocked" ON public.user_blocks
  FOR SELECT TO authenticated USING (blocker_id = auth.uid());

CREATE OR REPLACE FUNCTION public.report_content(p_kind text, p_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_club  uuid := public.user_club_id();
  v_who   uuid;
  v_body  text;
  v_image text;
  v_from  text;
  v_about text;
BEGIN
  IF v_club IS NULL OR public.user_role() <> 'athlete' THEN RAISE EXCEPTION 'Not in a team'; END IF;
  IF p_kind = 'message' THEN
    SELECT sender_id, body, image_path INTO v_who, v_body, v_image
    FROM public.messages WHERE id = p_id AND club_id = v_club AND deleted_at IS NULL;
  ELSIF p_kind = 'poll' THEN
    SELECT p.created_by, p.question || coalesce(E'\n' || (
             SELECT string_agg(o.label, E'\n' ORDER BY o.position)
             FROM public.poll_options o WHERE o.poll_id = p.id AND o.label IS NOT NULL), '')
      INTO v_who, v_body
    FROM public.polls p WHERE p.id = p_id AND p.club_id = v_club AND p.removed_at IS NULL;
  END IF;
  IF v_who IS NULL THEN RAISE EXCEPTION 'This is already gone'; END IF;
  IF v_who = auth.uid() THEN RAISE EXCEPTION 'This is your own'; END IF;

  INSERT INTO public.content_reports (club_id, reporter_id, reported_id, kind, target_id, body, image_path)
  VALUES (v_club, auth.uid(), v_who, p_kind, p_id, v_body, v_image)
  ON CONFLICT (reporter_id, target_id) DO NOTHING;
  IF NOT FOUND THEN RETURN; END IF;

  SELECT full_name INTO v_from  FROM public.profiles WHERE id = auth.uid();
  SELECT full_name INTO v_about FROM public.profiles WHERE id = v_who;
  -- The team admin can remove it; the operators see that somebody does. Never
  -- the person it is about.
  PERFORM public.push_to(
    ARRAY(SELECT id FROM public.profiles
           WHERE club_id = v_club AND is_club_manager AND removed_at IS NULL AND id NOT IN (v_who, auth.uid())
          UNION SELECT profile_id FROM public.app_operators WHERE profile_id NOT IN (v_who, auth.uid())),
    'Noe er rapportert', 'Something was reported',
    v_from || ' rapporterte noe fra ' || v_about, v_from || ' reported something from ' || v_about,
    jsonb_build_object('screen', CASE WHEN p_kind = 'poll' THEN 'activities' ELSE 'chat' END));
END $$;

CREATE OR REPLACE FUNCTION public.set_blocked(p_profile_id uuid, p_blocked boolean)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_club uuid := public.user_club_id();
BEGIN
  IF v_club IS NULL THEN RAISE EXCEPTION 'Not in a team'; END IF;
  IF NOT p_blocked THEN
    DELETE FROM public.user_blocks WHERE blocker_id = auth.uid() AND blocked_id = p_profile_id;
    RETURN;
  END IF;
  IF p_profile_id = auth.uid()
     OR NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = p_profile_id AND club_id = v_club) THEN
    RAISE EXCEPTION 'That person is not on your team';
  END IF;
  INSERT INTO public.user_blocks (blocker_id, blocked_id) VALUES (auth.uid(), p_profile_id)
  ON CONFLICT DO NOTHING;
  IF FOUND THEN
    PERFORM public.push_to(
      ARRAY(SELECT profile_id FROM public.app_operators WHERE profile_id NOT IN (p_profile_id, auth.uid())),
      'Noen er blokkert', 'Someone was blocked',
      'En spiller blokkerte en lagkamerat', 'A player blocked a teammate', '{}'::jsonb);
  END IF;
END $$;

-- A blocked person's messages neither notify nor count as unread.
CREATE OR REPLACE FUNCTION public.push_on_message()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_name text := (SELECT full_name FROM public.profiles WHERE id = NEW.sender_id);
BEGIN
  PERFORM public.push_to(
    ARRAY(SELECT p.id FROM public.profiles p
          LEFT JOIN public.chat_reads r ON r.profile_id = p.id
          WHERE p.club_id = NEW.club_id AND p.role = 'athlete' AND p.removed_at IS NULL
            AND p.id <> NEW.sender_id AND NOT coalesce(r.muted, false)
            AND NOT EXISTS (SELECT 1 FROM public.user_blocks b
                            WHERE b.blocker_id = p.id AND b.blocked_id = NEW.sender_id)),
    v_name, v_name,
    coalesce(left(NEW.body, 140), '📷 Bilde'), coalesce(left(NEW.body, 140), '📷 Photo'),
    jsonb_build_object('screen', 'chat'));
  RETURN NULL;
END $$;

CREATE OR REPLACE FUNCTION public.push_on_poll()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM public.push_to(
    ARRAY(SELECT p.id FROM public.profiles p
          WHERE p.club_id = NEW.club_id AND p.role = 'athlete' AND p.removed_at IS NULL AND p.id <> NEW.created_by
            AND NOT EXISTS (SELECT 1 FROM public.user_blocks b
                            WHERE b.blocker_id = p.id AND b.blocked_id = NEW.created_by)),
    'Ny avstemning', 'New poll',
    NEW.question, NEW.question,
    jsonb_build_object('screen', 'activities'));
  RETURN NULL;
END $$;

CREATE OR REPLACE FUNCTION public.chat_unread()
RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT least(count(*), 99)::int FROM public.messages m
  WHERE m.club_id = public.user_club_id() AND public.user_role() = 'athlete'
    AND m.sender_id <> auth.uid() AND m.deleted_at IS NULL
    AND NOT EXISTS (SELECT 1 FROM public.user_blocks b
                    WHERE b.blocker_id = auth.uid() AND b.blocked_id = m.sender_id)
    AND m.created_at > coalesce((SELECT last_read_at FROM public.chat_reads WHERE profile_id = auth.uid()),
                                (SELECT created_at FROM public.profiles WHERE id = auth.uid()))
$$;

-- polls_for_me: as before, minus polls from someone you blocked or that you reported.
CREATE OR REPLACE FUNCTION public.polls_for_me()
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce(jsonb_agg(row ORDER BY (row->>'open')::boolean DESC, row->>'created_at' DESC), '[]'::jsonb)
  FROM (
    SELECT jsonb_build_object(
      'id', p.id,
      'question', p.question,
      'kind', p.kind,
      'created_at', p.created_at,
      'closes_at', coalesce(p.ended_at, p.closes_at),
      'open', public.poll_is_open(p),
      'mine', p.created_by = auth.uid(),
      'can_remove', p.created_by = auth.uid() OR public.is_fine_manager()
        OR EXISTS (SELECT 1 FROM public.profiles WHERE id = auth.uid() AND is_club_manager),
      'creator', (SELECT full_name FROM public.profiles WHERE id = p.created_by),
      'my_vote', (SELECT option_id FROM public.poll_votes WHERE poll_id = p.id AND voter_id = auth.uid()),
      'voters', (SELECT count(*) FROM public.poll_votes WHERE poll_id = p.id),
      'squad', (SELECT count(*) FROM public.profiles
                WHERE club_id = p.club_id AND role = 'athlete' AND removed_at IS NULL),
      'options', (
        SELECT jsonb_agg(jsonb_build_object(
          'id', o.id,
          'label', coalesce(o.label, pr.full_name),
          'player_id', o.player_id,
          'votes', CASE WHEN public.poll_is_open(p) THEN NULL
                        ELSE (SELECT count(*) FROM public.poll_votes v WHERE v.option_id = o.id) END
        ) ORDER BY o.position)
        FROM public.poll_options o LEFT JOIN public.profiles pr ON pr.id = o.player_id
        WHERE o.poll_id = p.id
      )
    ) AS row
    FROM public.polls p
    WHERE p.club_id = public.user_club_id() AND public.user_role() = 'athlete'
      AND p.removed_at IS NULL
      AND p.created_at > now() - interval '30 days'
      AND NOT EXISTS (SELECT 1 FROM public.user_blocks b
                      WHERE b.blocker_id = auth.uid() AND b.blocked_id = p.created_by)
      AND NOT EXISTS (SELECT 1 FROM public.content_reports c
                      WHERE c.reporter_id = auth.uid() AND c.target_id = p.id)
  ) s
$$;

-- ── Word filter ─────────────────────────────────────────────────────────────
-- Slurs and "kill yourself", not swearing: this is a dressing room. Whole
-- words only, and nothing that is an ordinary word in one of the five
-- languages (Spanish "negro", French "retard", Norwegian "kys" and "soper").
-- Each row is a regular expression. A match is stored as ***.
CREATE TABLE public.blocked_words (pattern text PRIMARY KEY);
ALTER TABLE public.blocked_words ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.blocked_words FROM anon, authenticated;
INSERT INTO public.blocked_words (pattern) VALUES
  ('n[i1]gg(er|a|ah)s?'), ('neger(en|e|ne)?'), ('n[èe]gres?'), ('svarting(en|er|ene)?'),
  ('pakkis(en|er|ene)?'), ('fagg?ots?'), ('trann(y|ies)'), ('kikes?'), ('jødesvin'),
  ('judensau'), ('schwuchteln?'), ('kanaken?'), ('maric[oó]n(es)?'), ('sudacas?'),
  ('bougnoules?'), ('p[ée]d[ée]s?'), ('retarded'), ('mongoloid(e|er)?'),
  ('heil hitler'), ('sieg heil'), ('kill yourself'), ('drep deg selv'),
  ('ta livet av deg'), ('bring dich um'), ('m[áa]tate'), ('suicide[- ]toi');

CREATE OR REPLACE FUNCTION public.clean_text(p_text text)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT CASE WHEN p_text IS NULL THEN NULL ELSE coalesce(
    regexp_replace(p_text, '\m(' || (SELECT string_agg(pattern, '|') FROM public.blocked_words) || ')\M', '***', 'gi'),
    p_text) END
$$;

-- One trigger function for every place players write; the columns are its arguments.
CREATE OR REPLACE FUNCTION public.filter_words()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_row jsonb := to_jsonb(NEW); v_col text;
BEGIN
  FOREACH v_col IN ARRAY TG_ARGV LOOP
    IF v_row->>v_col IS NOT NULL THEN
      NEW := jsonb_populate_record(NEW, jsonb_build_object(v_col, public.clean_text(v_row->>v_col)));
    END IF;
  END LOOP;
  RETURN NEW;
END $$;

CREATE TRIGGER filter_words BEFORE INSERT OR UPDATE OF body      ON public.messages     FOR EACH ROW EXECUTE FUNCTION public.filter_words('body');
CREATE TRIGGER filter_words BEFORE INSERT OR UPDATE OF question  ON public.polls        FOR EACH ROW EXECUTE FUNCTION public.filter_words('question');
CREATE TRIGGER filter_words BEFORE INSERT OR UPDATE OF label     ON public.poll_options FOR EACH ROW EXECUTE FUNCTION public.filter_words('label');
CREATE TRIGGER filter_words BEFORE INSERT OR UPDATE OF name      ON public.fine_rules   FOR EACH ROW EXECUTE FUNCTION public.filter_words('name');
CREATE TRIGGER filter_words BEFORE INSERT OR UPDATE OF note      ON public.fines        FOR EACH ROW EXECUTE FUNCTION public.filter_words('note');
CREATE TRIGGER filter_words BEFORE INSERT OR UPDATE OF opponent, location, notes ON public.matches FOR EACH ROW EXECUTE FUNCTION public.filter_words('opponent', 'location', 'notes');
CREATE TRIGGER filter_words BEFORE INSERT OR UPDATE OF full_name ON public.profiles     FOR EACH ROW EXECUTE FUNCTION public.filter_words('full_name');
CREATE TRIGGER filter_words BEFORE INSERT OR UPDATE OF name      ON public.clubs        FOR EACH ROW EXECUTE FUNCTION public.filter_words('name');

-- ── Delete account ──────────────────────────────────────────────────────────
-- The login really goes (the delete-account Edge Function does that part). The
-- profile row stays as a nameless "Former player", because the team's fines and
-- payments hang on it and the pot has to keep adding up. For that the row must
-- be able to outlive its auth user:
ALTER TABLE public.profiles DROP CONSTRAINT profiles_id_fkey;

CREATE OR REPLACE FUNCTION public.account_photo_paths(p_user uuid)
RETURNS SETOF text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT name FROM storage.objects WHERE bucket_id = 'chat-images' AND owner_id = p_user::text
$$;

CREATE OR REPLACE FUNCTION public.delete_account_data(p_user uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_club  uuid;
  v_lang  text;
  v_admin boolean;
  v_next  uuid;
BEGIN
  SELECT club_id, language, is_club_manager INTO v_club, v_lang, v_admin
  FROM public.profiles WHERE id = p_user FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;

  -- A team is never left without someone to run it: the longest-standing
  -- teammate takes over.
  IF v_admin AND NOT EXISTS (SELECT 1 FROM public.profiles
       WHERE club_id = v_club AND is_club_manager AND removed_at IS NULL AND id <> p_user) THEN
    UPDATE public.profiles SET is_club_manager = true WHERE id = (
      SELECT id FROM public.profiles
      WHERE club_id = v_club AND role = 'athlete' AND removed_at IS NULL AND id <> p_user
      ORDER BY created_at LIMIT 1);
  END IF;
  SELECT id INTO v_next FROM public.profiles
   WHERE club_id = v_club AND is_club_manager AND role = 'athlete' AND removed_at IS NULL AND id <> p_user
   ORDER BY created_at LIMIT 1;
  -- The Vipps number is the leaver's own phone number.
  UPDATE public.clubs SET fine_manager_id = v_next, fine_vipps_number = NULL
   WHERE fine_manager_id = p_user;

  -- What they wrote. Messages become "removed" rather than vanish, so phones
  -- that already hold them are told to drop the words too.
  UPDATE public.messages
     SET body = NULL, image_path = NULL, image_w = NULL, image_h = NULL,
         deleted_at = coalesce(deleted_at, now()), deleted_by = coalesce(deleted_by, p_user)
   WHERE sender_id = p_user;
  DELETE FROM public.polls WHERE created_by = p_user;
  UPDATE public.fines SET note = NULL WHERE athlete_id = p_user OR issued_by = p_user;

  -- What is only about them.
  DELETE FROM public.content_reports     WHERE reporter_id = p_user OR reported_id = p_user;
  DELETE FROM public.user_blocks         WHERE blocker_id = p_user OR blocked_id = p_user;
  DELETE FROM public.app_operators       WHERE profile_id = p_user;
  DELETE FROM public.chat_reads          WHERE profile_id = p_user;
  DELETE FROM public.fine_reactions      WHERE profile_id = p_user;
  DELETE FROM public.fine_payment_claims WHERE athlete_id = p_user AND status <> 'confirmed';
  DELETE FROM public.event_assignments   WHERE athlete_id = p_user;
  DELETE FROM public.group_members       WHERE athlete_id = p_user;
  DELETE FROM public.match_feedback      WHERE athlete_id = p_user;
  DELETE FROM public.self_assessments    WHERE athlete_id = p_user;
  DELETE FROM public.tasks               WHERE assigned_to = p_user;

  UPDATE public.profiles
     SET full_name = CASE WHEN v_lang = 'no' THEN 'Tidligere spiller' ELSE 'Former player' END,
         avatar_url = NULL, push_token = NULL, squad_number = NULL,
         is_club_manager = false, removed_at = coalesce(removed_at, now())
   WHERE id = p_user;
END $$;

-- ── Who may call what ───────────────────────────────────────────────────────
REVOKE ALL ON FUNCTION public.report_content(text, uuid), public.set_blocked(uuid, boolean),
  public.clean_text(text), public.filter_words(),
  public.account_photo_paths(uuid), public.delete_account_data(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.report_content(text, uuid), public.set_blocked(uuid, boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.account_photo_paths(uuid), public.delete_account_data(uuid) TO service_role;
