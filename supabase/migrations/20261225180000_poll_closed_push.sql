-- A poll has closed → everyone who voted, and whoever made it. Applied 25 Dec 2026.
-- The winner is left out: people open the app to see it.

ALTER TABLE public.polls ADD COLUMN IF NOT EXISTS closed_push_at timestamptz;

-- Polls that closed before this existed stay quiet.
UPDATE public.polls SET closed_push_at = now()
 WHERE closed_push_at IS NULL AND coalesce(ended_at, closes_at) <= now();

-- Marks each poll in the same statement that picks it, so nobody is told twice.
-- Only its maker can end a poll early, and they need no telling that they did.
CREATE OR REPLACE FUNCTION public.push_closed_polls() RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE p record;
BEGIN
  FOR p IN
    UPDATE public.polls SET closed_push_at = now()
     WHERE closed_push_at IS NULL AND removed_at IS NULL
       AND coalesce(ended_at, closes_at) <= now()
    RETURNING id, club_id, created_by, question, ended_at
  LOOP
    PERFORM public.push_to(
      ARRAY(SELECT m.id FROM public.profiles m
             WHERE m.club_id = p.club_id AND m.role = 'athlete' AND m.removed_at IS NULL
               AND CASE WHEN m.id = p.created_by THEN p.ended_at IS NULL
                        ELSE EXISTS (SELECT 1 FROM public.poll_votes v
                                      WHERE v.poll_id = p.id AND v.voter_id = m.id) END),
      'Avstemningen er ferdig', 'The vote is in',
      p.question, p.question,
      jsonb_build_object('screen', 'activities'));
  END LOOP;
END $$;
REVOKE ALL ON FUNCTION public.push_closed_polls() FROM PUBLIC, anon, authenticated;

-- Ended by its maker: told at once rather than at the next five minutes.
CREATE OR REPLACE FUNCTION public.end_poll(p_poll_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  UPDATE public.polls SET ended_at = now()
  WHERE id = p_poll_id AND created_by = auth.uid() AND club_id = public.user_club_id()
    AND ended_at IS NULL AND removed_at IS NULL AND now() < closes_at;
  IF FOUND THEN PERFORM public.push_closed_polls(); END IF;
END $$;

SELECT cron.schedule('poll-closed', '*/5 * * * *', 'SELECT public.push_closed_polls()');
