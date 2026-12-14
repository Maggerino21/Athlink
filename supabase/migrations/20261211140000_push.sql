-- ════════════════════════════════════════════════════════════════════════════
-- Push notifications, sent from the database.
--
-- Events that matter to a player (a fine, a payment answered, a new poll, and
-- later chat) fire a trigger that posts to Expo's push API through pg_net.
-- Tokens never leave the server: the client only ever writes its OWN token
-- (set_push_token), and the triggers pick recipients by member id. This
-- replaces sending through the `send-notification` edge function, which took
-- raw tokens from the client.
--
-- Copy is Norwegian for language = 'no', English for everyone else — the
-- other three UI languages fall back to English here.
-- ════════════════════════════════════════════════════════════════════════════

CREATE EXTENSION IF NOT EXISTS pg_net;

-- Send one notification to each of these members who has a token. Fire and
-- forget: pg_net queues the request and the transaction never waits on it.
CREATE OR REPLACE FUNCTION public.push_to(
  p_ids uuid[], p_title_no text, p_title_en text, p_body_no text, p_body_en text, p_data jsonb DEFAULT '{}'
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions AS $$
DECLARE v_msgs jsonb;
BEGIN
  SELECT jsonb_agg(jsonb_build_object(
           'to', p.push_token,
           'title', CASE WHEN p.language = 'no' THEN p_title_no ELSE p_title_en END,
           'body',  CASE WHEN p.language = 'no' THEN p_body_no  ELSE p_body_en  END,
           'data', p_data,
           'sound', 'default'))
  INTO v_msgs
  FROM public.profiles p
  WHERE p.id = ANY (p_ids) AND p.push_token IS NOT NULL AND p.removed_at IS NULL;

  IF v_msgs IS NULL THEN RETURN; END IF;

  -- Expo takes up to 100 messages per request.
  FOR i IN 0 .. (jsonb_array_length(v_msgs) - 1) / 100 LOOP
    PERFORM net.http_post(
      url := 'https://exp.host/--/api/v2/push/send',
      headers := '{"Content-Type": "application/json", "Accept": "application/json"}'::jsonb,
      body := (SELECT jsonb_agg(m) FROM (
                 SELECT m FROM jsonb_array_elements(v_msgs) WITH ORDINALITY AS t(m, n)
                 WHERE n > i * 100 AND n <= (i + 1) * 100) s)
    );
  END LOOP;
END $$;
REVOKE EXECUTE ON FUNCTION public.push_to(uuid[], text, text, text, text, jsonb) FROM PUBLIC, anon, authenticated;

-- A phone's token belongs to whoever signed in on it last. Clearing it from
-- every other profile stops a shared or handed-down phone getting someone
-- else's notifications. Null clears your own (sign out).
CREATE OR REPLACE FUNCTION public.set_push_token(p_token text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF auth.uid() IS NULL THEN RETURN; END IF;
  IF p_token IS NOT NULL THEN
    UPDATE public.profiles SET push_token = NULL WHERE push_token = p_token AND id <> auth.uid();
  END IF;
  UPDATE public.profiles SET push_token = p_token WHERE id = auth.uid();
END $$;
REVOKE EXECUTE ON FUNCTION public.set_push_token(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_push_token(text) TO authenticated;

-- ── Triggers ─────────────────────────────────────────────────────────────────

-- A fine the botsjef gave (not the nightly automatic ones — those would wake
-- the whole squad at 01:15).
CREATE OR REPLACE FUNCTION public.push_on_fine() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.issued_by IS NOT NULL THEN
    PERFORM public.push_to(ARRAY[NEW.athlete_id],
      'Du har fått en bot', 'You got a fine',
      NEW.name || ' · ' || NEW.amount || ' kr', NEW.name || ' · ' || NEW.amount || ' kr',
      jsonb_build_object('screen', 'fines'));
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER push_on_fine AFTER INSERT ON public.fines
  FOR EACH ROW EXECUTE FUNCTION public.push_on_fine();

-- "I've paid" → the botsjef. Answered → the player.
CREATE OR REPLACE FUNCTION public.push_on_claim() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_name    text := (SELECT full_name FROM public.profiles WHERE id = NEW.athlete_id);
  v_manager uuid := (SELECT fine_manager_id FROM public.clubs WHERE id = NEW.club_id);
BEGIN
  IF TG_OP = 'INSERT' AND v_manager IS NOT NULL THEN
    PERFORM public.push_to(ARRAY[v_manager],
      'Betaling å bekrefte', 'Payment to confirm',
      v_name || ' sier hen har betalt ' || NEW.amount || ' kr',
      v_name || ' says they paid ' || NEW.amount || ' kr',
      jsonb_build_object('screen', 'fines'));
  ELSIF TG_OP = 'UPDATE' AND OLD.status = 'pending' AND NEW.status = 'confirmed' THEN
    PERFORM public.push_to(ARRAY[NEW.athlete_id],
      'Betaling bekreftet', 'Payment confirmed',
      NEW.amount || ' kr er registrert som betalt.', NEW.amount || ' kr is marked as paid.',
      jsonb_build_object('screen', 'fines'));
  ELSIF TG_OP = 'UPDATE' AND OLD.status = 'pending' AND NEW.status = 'rejected' THEN
    PERFORM public.push_to(ARRAY[NEW.athlete_id],
      'Betalingen kom ikke fram', 'Payment not received',
      'Botsjefen fant ikke ' || NEW.amount || ' kr. Sjekk Vipps og prøv igjen.',
      'The fine manager didn''t find ' || NEW.amount || ' kr. Check Vipps and try again.',
      jsonb_build_object('screen', 'fines'));
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER push_on_claim AFTER INSERT OR UPDATE ON public.fine_payment_claims
  FOR EACH ROW EXECUTE FUNCTION public.push_on_claim();

-- A new poll → the whole squad except whoever made it.
CREATE OR REPLACE FUNCTION public.push_on_poll() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM public.push_to(
    ARRAY(SELECT id FROM public.profiles
          WHERE club_id = NEW.club_id AND role = 'athlete' AND removed_at IS NULL AND id <> NEW.created_by),
    'Ny avstemning', 'New poll',
    NEW.question, NEW.question,
    jsonb_build_object('screen', 'activities'));
  RETURN NULL;
END $$;
CREATE TRIGGER push_on_poll AFTER INSERT ON public.polls
  FOR EACH ROW EXECUTE FUNCTION public.push_on_poll();
