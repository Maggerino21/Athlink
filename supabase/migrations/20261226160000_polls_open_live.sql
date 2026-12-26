-- Polls: anonymous or open, live results, and done when everyone has voted.
--
-- * `polls.anonymous`, chosen when the poll is made and never changed after:
--   people vote on that promise. Every poll made before this is anonymous.
-- * polls_for_me() gives the count per answer while the poll is open, and the
--   names only when the poll is not anonymous. A player can still read no vote
--   row but their own, so the names have no other way out.
-- * The last vote ends the poll. `ended_by` is whoever ended it, by hand or by
--   voting last: they are the one person who needs no notification about it.
-- * Every change sends a 'poll' event on the team's chat topic, with no word of
--   who did what; phones then ask polls_for_me() again.

ALTER TABLE public.polls
  ADD COLUMN IF NOT EXISTS anonymous boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS ended_by uuid REFERENCES public.profiles(id);

DROP FUNCTION public.create_poll(text, text, text[], timestamptz);
CREATE FUNCTION public.create_poll(
  p_question text, p_kind text, p_options text[], p_closes_at timestamptz, p_anonymous boolean DEFAULT true)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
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

  INSERT INTO public.polls (club_id, created_by, question, kind, closes_at, anonymous)
  VALUES (v_club, auth.uid(), btrim(p_question), p_kind, p_closes_at, coalesce(p_anonymous, true))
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

-- End every open poll (or just this one) that has nobody left to vote. Someone
-- who blocked its maker or reported it cannot see it, so it does not wait for
-- them. A team of one is left alone: the others have not joined yet.
CREATE OR REPLACE FUNCTION public.end_full_polls(p_poll_id uuid DEFAULT NULL)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  UPDATE public.polls p SET ended_at = now(), ended_by = auth.uid()
  WHERE (p_poll_id IS NULL OR p.id = p_poll_id) AND public.poll_is_open(p)
    AND (SELECT count(*) FROM public.profiles m
          WHERE m.club_id = p.club_id AND m.role = 'athlete' AND m.removed_at IS NULL) > 1
    AND EXISTS (SELECT 1 FROM public.poll_votes v WHERE v.poll_id = p.id)
    AND NOT EXISTS (
      SELECT 1 FROM public.profiles m
       WHERE m.club_id = p.club_id AND m.role = 'athlete' AND m.removed_at IS NULL
         AND NOT EXISTS (SELECT 1 FROM public.poll_votes v WHERE v.poll_id = p.id AND v.voter_id = m.id)
         AND NOT EXISTS (SELECT 1 FROM public.user_blocks b WHERE b.blocker_id = m.id AND b.blocked_id = p.created_by)
         AND NOT EXISTS (SELECT 1 FROM public.content_reports c WHERE c.reporter_id = m.id AND c.target_id = p.id));
  RETURN FOUND;
END $$;

-- `p_open_ok`: the app has told this voter that names show. Versions from before
-- open polls say "votes are secret", so a vote from one is turned away there.
DROP FUNCTION public.cast_vote(uuid, uuid);
CREATE FUNCTION public.cast_vote(p_poll_id uuid, p_option_id uuid, p_open_ok boolean DEFAULT false)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_poll public.polls%ROWTYPE;
  v_opt  public.poll_options%ROWTYPE;
BEGIN
  -- Locked, so that of two last votes at once, the second sees the first.
  SELECT * INTO v_poll FROM public.polls
  WHERE id = p_poll_id AND club_id = public.user_club_id() AND public.user_role() = 'athlete'
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'That poll does not exist'; END IF;
  IF NOT public.poll_is_open(v_poll) THEN RAISE EXCEPTION 'The vote has ended'; END IF;
  IF NOT v_poll.anonymous AND NOT coalesce(p_open_ok, false) THEN
    RAISE EXCEPTION 'Everyone can see who voted for what in this poll, and your app is too old to show that. Swipe the app away, open it and wait 10 seconds, then do it once more.';
  END IF;

  SELECT * INTO v_opt FROM public.poll_options WHERE id = p_option_id AND poll_id = p_poll_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'That answer is not in this poll'; END IF;
  IF v_opt.player_id = auth.uid() THEN RAISE EXCEPTION 'You cannot vote for yourself'; END IF;

  INSERT INTO public.poll_votes (poll_id, voter_id, option_id)
  VALUES (p_poll_id, auth.uid(), p_option_id)
  ON CONFLICT (poll_id, voter_id) DO UPDATE SET option_id = EXCLUDED.option_id, created_at = now();

  IF public.end_full_polls(p_poll_id) THEN PERFORM public.push_closed_polls(); END IF;
END $$;

CREATE OR REPLACE FUNCTION public.end_poll(p_poll_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  UPDATE public.polls SET ended_at = now(), ended_by = auth.uid()
  WHERE id = p_poll_id AND created_by = auth.uid() AND club_id = public.user_club_id()
    AND ended_at IS NULL AND removed_at IS NULL AND now() < closes_at;
  IF FOUND THEN PERFORM public.push_closed_polls(); END IF;
END $$;

-- Also every five minutes, when it catches a poll whose last missing voter left
-- the team.
CREATE OR REPLACE FUNCTION public.push_closed_polls() RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE p record;
BEGIN
  PERFORM public.end_full_polls();
  FOR p IN
    UPDATE public.polls SET closed_push_at = now()
     WHERE closed_push_at IS NULL AND removed_at IS NULL
       AND coalesce(ended_at, closes_at) <= now()
    RETURNING id, club_id, created_by, question, ended_by
  LOOP
    PERFORM public.push_to(
      ARRAY(SELECT m.id FROM public.profiles m
             WHERE m.club_id = p.club_id AND m.role = 'athlete' AND m.removed_at IS NULL
               AND m.id IS DISTINCT FROM p.ended_by
               AND (m.id = p.created_by
                    OR EXISTS (SELECT 1 FROM public.poll_votes v WHERE v.poll_id = p.id AND v.voter_id = m.id))),
      'Avstemningen er ferdig', 'The vote is in',
      p.question, p.question,
      jsonb_build_object('screen', 'activities'));
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION public.polls_for_me()
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce(jsonb_agg(row ORDER BY (row->>'open')::boolean DESC, row->>'created_at' DESC), '[]'::jsonb)
  FROM (
    SELECT jsonb_build_object(
      'id', p.id,
      'question', p.question,
      'kind', p.kind,
      'anonymous', p.anonymous,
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
          'votes', (SELECT count(*) FROM public.poll_votes v WHERE v.option_id = o.id),
          'who', CASE WHEN p.anonymous THEN NULL ELSE (
            SELECT coalesce(jsonb_agg(jsonb_build_object('id', w.id, 'name', w.full_name) ORDER BY v.created_at), '[]'::jsonb)
            FROM public.poll_votes v JOIN public.profiles w ON w.id = v.voter_id
            WHERE v.option_id = o.id) END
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

CREATE OR REPLACE FUNCTION public.broadcast_poll() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_poll uuid; v_club uuid;
BEGIN
  IF TG_TABLE_NAME = 'polls' THEN v_poll := NEW.id; v_club := NEW.club_id;
  ELSE
    v_poll := NEW.poll_id;
    SELECT club_id INTO v_club FROM public.polls WHERE id = v_poll;
  END IF;
  PERFORM realtime.send(jsonb_build_object('poll_id', v_poll), 'poll', 'chat:' || v_club::text, true);
  RETURN NULL;
END $$;
CREATE TRIGGER broadcast_poll AFTER INSERT OR UPDATE OF ended_at, removed_at ON public.polls
  FOR EACH ROW EXECUTE FUNCTION public.broadcast_poll();
CREATE TRIGGER broadcast_poll AFTER INSERT OR UPDATE ON public.poll_votes
  FOR EACH ROW EXECUTE FUNCTION public.broadcast_poll();

REVOKE ALL ON FUNCTION public.end_full_polls(uuid), public.broadcast_poll(), public.push_closed_polls()
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.create_poll(text, text, text[], timestamptz, boolean),
  public.cast_vote(uuid, uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_poll(text, text, text[], timestamptz, boolean),
  public.cast_vote(uuid, uuid, boolean) TO authenticated;
