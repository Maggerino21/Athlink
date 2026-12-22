-- ════════════════════════════════════════════════════════════════════════════
-- Two notifications about matches: one when a match is added, one an hour
-- before kick-off. Same plumbing as the rest (push_to, 20261211140000_push.sql).
-- ════════════════════════════════════════════════════════════════════════════

-- When the hour-before notification went out. Null = still to send.
ALTER TABLE public.matches ADD COLUMN reminded_at timestamptz;
-- Matches already under way or played have nothing left to remind about.
UPDATE public.matches SET reminded_at = now() WHERE match_date <= now();

-- "søn. 27. des. kl. 12:00" / "Sun 27 Dec, 12:00", in Norwegian time.
CREATE OR REPLACE FUNCTION public.push_when(p_at timestamptz, p_no boolean)
RETURNS text LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT CASE WHEN p_no THEN
      (ARRAY['man.','tir.','ons.','tor.','fre.','lør.','søn.'])[extract(isodow FROM l)::int]
      || ' ' || extract(day FROM l)::int || '. '
      || (ARRAY['jan.','feb.','mars','april','mai','juni','juli','aug.','sep.','okt.','nov.','des.'])[extract(month FROM l)::int]
      || ' kl. ' || to_char(l, 'HH24:MI')
    ELSE
      (ARRAY['Mon','Tue','Wed','Thu','Fri','Sat','Sun'])[extract(isodow FROM l)::int]
      || ' ' || extract(day FROM l)::int || ' '
      || (ARRAY['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'])[extract(month FROM l)::int]
      || ', ' || to_char(l, 'HH24:MI')
    END
  FROM (SELECT p_at AT TIME ZONE 'Europe/Oslo' AS l) x
$$;

-- A new kick-off gets a new reminder. A match less than an hour away gets none:
-- "in 1 hour" would be wrong, and "New match" has just said when it is.
CREATE OR REPLACE FUNCTION public.match_reminder_reset() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF TG_OP = 'INSERT' OR NEW.match_date IS DISTINCT FROM OLD.match_date THEN
    NEW.reminded_at := CASE WHEN NEW.match_date < now() + interval '1 hour' THEN now() END;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER match_reminder_reset BEFORE INSERT OR UPDATE OF match_date ON public.matches
  FOR EACH ROW EXECUTE FUNCTION public.match_reminder_reset();

-- Added by hand → the whole squad except whoever added it. Not the fixture
-- sync, which would send one per match in the season.
CREATE OR REPLACE FUNCTION public.push_on_match() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.source = 'manual' AND NEW.match_date > now() THEN
    PERFORM public.push_to(
      ARRAY(SELECT id FROM public.profiles
             WHERE club_id = NEW.club_id AND role = 'athlete' AND removed_at IS NULL
               AND id IS DISTINCT FROM NEW.created_by),
      CASE WHEN NEW.is_home THEN 'Ny kamp mot ' ELSE 'Ny bortekamp mot ' END || NEW.opponent,
      CASE WHEN NEW.is_home THEN 'New match vs ' ELSE 'New away match vs ' END || NEW.opponent,
      concat_ws(' · ', public.push_when(NEW.match_date, true), NEW.location),
      concat_ws(' · ', public.push_when(NEW.match_date, false), NEW.location),
      jsonb_build_object('screen', 'schedule'));
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER push_on_match AFTER INSERT ON public.matches
  FOR EACH ROW EXECUTE FUNCTION public.push_on_match();

-- An hour before kick-off → the whole squad. Marks each match in the same
-- statement that picks it, so nobody is told twice. If the job was down and
-- woke up late (under 45 minutes to go) it stays quiet rather than say "1 hour".
CREATE OR REPLACE FUNCTION public.push_match_reminders() RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE m record;
BEGIN
  FOR m IN
    UPDATE public.matches SET reminded_at = now()
     WHERE reminded_at IS NULL AND suppressed_at IS NULL AND status = 'upcoming'
       AND match_date > now() + interval '45 minutes'
       AND match_date <= now() + interval '1 hour'
    RETURNING club_id, opponent, match_date, location
  LOOP
    PERFORM public.push_to(
      ARRAY(SELECT id FROM public.profiles
             WHERE club_id = m.club_id AND role = 'athlete' AND removed_at IS NULL),
      'Kamp om 1 time', 'Match in 1 hour',
      concat_ws(' · ', 'Mot ' || m.opponent, to_char(m.match_date AT TIME ZONE 'Europe/Oslo', 'HH24:MI'), m.location),
      concat_ws(' · ', 'vs ' || m.opponent, to_char(m.match_date AT TIME ZONE 'Europe/Oslo', 'HH24:MI'), m.location),
      jsonb_build_object('screen', 'schedule'));
  END LOOP;
END $$;

REVOKE ALL ON FUNCTION public.push_when(timestamptz, boolean), public.match_reminder_reset(),
  public.push_on_match(), public.push_match_reminders() FROM PUBLIC, anon, authenticated;

-- Every five minutes, which is where kick-offs fall.
SELECT cron.schedule('match-reminders', '*/5 * * * *', 'SELECT public.push_match_reminders()');
