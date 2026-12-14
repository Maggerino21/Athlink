-- ════════════════════════════════════════════════════════════════════════════
-- Polls — the one voting engine (Man of the Match, awards, "who has to…").
--
-- Players only, like the fine box: every policy requires user_role() =
-- 'athlete', and is built on user_club_id(), so removed members are denied.
--
-- Anonymous by construction: a player can read only their OWN vote rows. Totals
-- come from polls_for_me(), a SECURITY DEFINER function that returns counts per
-- option only once a poll has closed — until then, just how many have voted.
--
-- Two kinds: 'text' (the creator writes 2–6 options) and 'players' (every
-- player in the squad at creation is an option, and you cannot vote for
-- yourself).
--
-- A poll closes at closes_at, or earlier when its creator ends it. No job
-- needed: "closed" is computed from the clock.
-- ════════════════════════════════════════════════════════════════════════════

CREATE TABLE public.polls (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  club_id     uuid NOT NULL REFERENCES public.clubs(id) ON DELETE CASCADE,
  created_by  uuid NOT NULL REFERENCES public.profiles(id),
  question    text NOT NULL CHECK (length(btrim(question)) BETWEEN 1 AND 140),
  kind        text NOT NULL CHECK (kind IN ('text', 'players')),
  closes_at   timestamptz NOT NULL,
  ended_at    timestamptz,               -- ended early by the creator
  removed_at  timestamptz,               -- taken down; hidden from everyone
  removed_by  uuid REFERENCES public.profiles(id),
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX polls_club ON public.polls (club_id, created_at DESC);

CREATE TABLE public.poll_options (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  poll_id    uuid NOT NULL REFERENCES public.polls(id) ON DELETE CASCADE,
  position   integer NOT NULL,
  label      text CHECK (label IS NULL OR length(btrim(label)) BETWEEN 1 AND 60),
  player_id  uuid REFERENCES public.profiles(id),
  CHECK ((label IS NULL) <> (player_id IS NULL))
);
CREATE INDEX poll_options_poll ON public.poll_options (poll_id, position);

CREATE TABLE public.poll_votes (
  poll_id     uuid NOT NULL REFERENCES public.polls(id) ON DELETE CASCADE,
  voter_id    uuid NOT NULL REFERENCES public.profiles(id),
  option_id   uuid NOT NULL REFERENCES public.poll_options(id) ON DELETE CASCADE,
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (poll_id, voter_id)
);

ALTER TABLE public.polls        ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.poll_options ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.poll_votes   ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Players read polls" ON public.polls
  FOR SELECT USING (club_id = public.user_club_id() AND public.user_role() = 'athlete' AND removed_at IS NULL);
CREATE POLICY "Players read poll options" ON public.poll_options
  FOR SELECT USING (EXISTS (
    SELECT 1 FROM public.polls p WHERE p.id = poll_id
      AND p.club_id = public.user_club_id() AND public.user_role() = 'athlete' AND p.removed_at IS NULL));
-- Your own vote only. This is the whole of the anonymity.
CREATE POLICY "Players read their own votes" ON public.poll_votes
  FOR SELECT USING (voter_id = auth.uid());

-- No direct writes on any of the three: everything below.

CREATE OR REPLACE FUNCTION public.poll_is_open(p public.polls)
RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT p.removed_at IS NULL AND p.ended_at IS NULL AND now() < p.closes_at
$$;

-- Make a poll. For 'players' the options are the squad; p_options is ignored.
CREATE OR REPLACE FUNCTION public.create_poll(
  p_question text, p_kind text, p_options text[], p_closes_at timestamptz
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_club uuid := public.user_club_id();
  v_id   uuid;
  v_opts text[];
BEGIN
  IF v_club IS NULL OR public.user_role() <> 'athlete' THEN
    RAISE EXCEPTION 'Only players can make polls';
  END IF;
  IF p_kind NOT IN ('text', 'players') THEN RAISE EXCEPTION 'Unknown kind of poll'; END IF;
  IF p_closes_at IS NULL OR p_closes_at <= now() + interval '1 minute'
     OR p_closes_at > now() + interval '30 days' THEN
    RAISE EXCEPTION 'Pick when the vote ends';
  END IF;

  IF p_kind = 'text' THEN
    SELECT coalesce(array_agg(btrim(o) ORDER BY i), '{}') INTO v_opts
    FROM unnest(p_options) WITH ORDINALITY AS t(o, i)
    WHERE length(btrim(coalesce(o, ''))) > 0;
    IF array_length(v_opts, 1) IS NULL OR array_length(v_opts, 1) < 2 THEN
      RAISE EXCEPTION 'Add at least two answers';
    END IF;
    IF array_length(v_opts, 1) > 6 THEN RAISE EXCEPTION 'At most six answers'; END IF;
  END IF;

  INSERT INTO public.polls (club_id, created_by, question, kind, closes_at)
  VALUES (v_club, auth.uid(), btrim(p_question), p_kind, p_closes_at)
  RETURNING id INTO v_id;

  IF p_kind = 'text' THEN
    INSERT INTO public.poll_options (poll_id, position, label)
    SELECT v_id, i, left(o, 60) FROM unnest(v_opts) WITH ORDINALITY AS t(o, i);
  ELSE
    INSERT INTO public.poll_options (poll_id, position, player_id)
    SELECT v_id, row_number() OVER (ORDER BY p.squad_number NULLS LAST, p.full_name), p.id
    FROM public.profiles p
    WHERE p.club_id = v_club AND p.role = 'athlete' AND p.removed_at IS NULL;
  END IF;
  RETURN v_id;
END $$;

-- Vote, or change your vote, while the poll is open.
CREATE OR REPLACE FUNCTION public.cast_vote(p_poll_id uuid, p_option_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_poll public.polls%ROWTYPE;
  v_opt  public.poll_options%ROWTYPE;
BEGIN
  SELECT * INTO v_poll FROM public.polls
  WHERE id = p_poll_id AND club_id = public.user_club_id() AND public.user_role() = 'athlete';
  IF NOT FOUND THEN RAISE EXCEPTION 'That poll does not exist'; END IF;
  IF NOT public.poll_is_open(v_poll) THEN RAISE EXCEPTION 'The vote has ended'; END IF;

  SELECT * INTO v_opt FROM public.poll_options WHERE id = p_option_id AND poll_id = p_poll_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'That answer is not in this poll'; END IF;
  IF v_opt.player_id = auth.uid() THEN RAISE EXCEPTION 'You cannot vote for yourself'; END IF;

  INSERT INTO public.poll_votes (poll_id, voter_id, option_id)
  VALUES (p_poll_id, auth.uid(), p_option_id)
  ON CONFLICT (poll_id, voter_id) DO UPDATE SET option_id = EXCLUDED.option_id, created_at = now();
END $$;

-- The creator ends the vote now.
CREATE OR REPLACE FUNCTION public.end_poll(p_poll_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  UPDATE public.polls SET ended_at = now()
  WHERE id = p_poll_id AND created_by = auth.uid() AND club_id = public.user_club_id()
    AND ended_at IS NULL AND removed_at IS NULL AND now() < closes_at;
END $$;

-- Take a poll down: its creator, the botsjef or a club manager — the
-- "designated person who can remove polls" the brief asks for with minors.
CREATE OR REPLACE FUNCTION public.remove_poll(p_poll_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_ok boolean;
BEGIN
  SELECT p.created_by = auth.uid()
      OR public.is_fine_manager()
      OR EXISTS (SELECT 1 FROM public.profiles WHERE id = auth.uid() AND is_club_manager AND removed_at IS NULL)
  INTO v_ok
  FROM public.polls p WHERE p.id = p_poll_id AND p.club_id = public.user_club_id();
  IF NOT coalesce(v_ok, false) THEN RAISE EXCEPTION 'You cannot remove this poll'; END IF;
  UPDATE public.polls SET removed_at = now(), removed_by = auth.uid() WHERE id = p_poll_id;
END $$;

-- Everything the polls screen shows, in one round trip. Newest first, last
-- 30 days. `results` is null while a poll is open: only the turnout is shown.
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
  ) s
$$;

REVOKE EXECUTE ON FUNCTION public.create_poll(text, text, text[], timestamptz) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.cast_vote(uuid, uuid) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.end_poll(uuid) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.remove_poll(uuid) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.polls_for_me() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_poll(text, text, text[], timestamptz) TO authenticated;
GRANT EXECUTE ON FUNCTION public.cast_vote(uuid, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.end_poll(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.remove_poll(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.polls_for_me() TO authenticated;
