-- ════════════════════════════════════════════════════════════════════════════
-- Team chat — one chat per team, everyone in it from the moment they join.
--
-- `messages` is the source of truth. Delivery is Realtime **Broadcast from the
-- database** (realtime.send in a trigger, on the private topic
-- 'chat:<club_id>'), not Postgres Changes, which checks RLS per subscriber per
-- change. Who may listen to a topic is decided by the policy on
-- realtime.messages below.
--
-- Players only, like the fine box and polls. Writes go through functions.
-- A deleted message keeps its row (so the thread doesn't jump) but loses its
-- text: the sender, the botsjef or a club manager can remove one — the brief's
-- "report and delete a message" floor for teams with minors.
-- ════════════════════════════════════════════════════════════════════════════

CREATE TABLE public.messages (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  club_id     uuid NOT NULL REFERENCES public.clubs(id) ON DELETE CASCADE,
  sender_id   uuid NOT NULL REFERENCES public.profiles(id),
  body        text,
  -- Set by the phone, so an optimistic message can be matched to its row and
  -- a retried send can never post twice.
  client_id   uuid NOT NULL UNIQUE,
  created_at  timestamptz NOT NULL DEFAULT now(),
  deleted_at  timestamptz,
  deleted_by  uuid REFERENCES public.profiles(id),
  CHECK ((deleted_at IS NULL AND length(btrim(body)) BETWEEN 1 AND 2000) OR (deleted_at IS NOT NULL AND body IS NULL))
);
CREATE INDEX messages_club_time ON public.messages (club_id, created_at DESC);

-- Where each member has read up to, and whether they muted the chat.
CREATE TABLE public.chat_reads (
  profile_id    uuid PRIMARY KEY REFERENCES public.profiles(id),
  last_read_at  timestamptz NOT NULL DEFAULT now(),
  muted         boolean NOT NULL DEFAULT false
);

ALTER TABLE public.messages   ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.chat_reads ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Players read their team chat" ON public.messages
  FOR SELECT USING (club_id = public.user_club_id() AND public.user_role() = 'athlete');
CREATE POLICY "Players read their own read marker" ON public.chat_reads
  FOR SELECT USING (profile_id = auth.uid());

-- Only members of the team may listen to its chat topic.
CREATE POLICY "Players listen to their team chat" ON realtime.messages
  FOR SELECT TO authenticated
  USING (
    realtime.messages.extension = 'broadcast'
    AND realtime.topic() = 'chat:' || public.user_club_id()::text
    AND public.user_role() = 'athlete'
  );

-- ── Actions ──────────────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.send_message(p_body text, p_client_id uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_club uuid := public.user_club_id();
  v_id   uuid;
BEGIN
  IF v_club IS NULL OR public.user_role() <> 'athlete' THEN
    RAISE EXCEPTION 'Only players can write in the team chat';
  END IF;
  IF length(btrim(coalesce(p_body, ''))) = 0 THEN RAISE EXCEPTION 'Write something first'; END IF;

  INSERT INTO public.messages (club_id, sender_id, body, client_id)
  VALUES (v_club, auth.uid(), left(btrim(p_body), 2000), p_client_id)
  ON CONFLICT (client_id) DO NOTHING
  RETURNING id INTO v_id;
  -- A retry of a send that already landed: hand back the original.
  IF v_id IS NULL THEN
    SELECT id INTO v_id FROM public.messages WHERE client_id = p_client_id AND sender_id = auth.uid();
  END IF;

  INSERT INTO public.chat_reads (profile_id, last_read_at) VALUES (auth.uid(), now())
  ON CONFLICT (profile_id) DO UPDATE SET last_read_at = now();
  RETURN v_id;
END $$;

CREATE OR REPLACE FUNCTION public.delete_message(p_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_ok boolean;
BEGIN
  SELECT m.sender_id = auth.uid()
      OR public.is_fine_manager()
      OR EXISTS (SELECT 1 FROM public.profiles WHERE id = auth.uid() AND is_club_manager AND removed_at IS NULL)
  INTO v_ok
  FROM public.messages m
  WHERE m.id = p_id AND m.club_id = public.user_club_id() AND m.deleted_at IS NULL;
  IF NOT coalesce(v_ok, false) THEN RAISE EXCEPTION 'You cannot remove this message'; END IF;
  UPDATE public.messages SET body = NULL, deleted_at = now(), deleted_by = auth.uid() WHERE id = p_id;
END $$;

CREATE OR REPLACE FUNCTION public.mark_chat_read()
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  INSERT INTO public.chat_reads (profile_id, last_read_at) VALUES (auth.uid(), now())
  ON CONFLICT (profile_id) DO UPDATE SET last_read_at = now();
$$;

CREATE OR REPLACE FUNCTION public.set_chat_muted(p_muted boolean)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  INSERT INTO public.chat_reads (profile_id, muted) VALUES (auth.uid(), p_muted)
  ON CONFLICT (profile_id) DO UPDATE SET muted = p_muted;
$$;

-- Messages from others since you last read. Capped at 99: a badge needs no more.
CREATE OR REPLACE FUNCTION public.chat_unread()
RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT least(count(*), 99)::int FROM public.messages m
  WHERE m.club_id = public.user_club_id() AND public.user_role() = 'athlete'
    AND m.sender_id <> auth.uid() AND m.deleted_at IS NULL
    AND m.created_at > coalesce((SELECT last_read_at FROM public.chat_reads WHERE profile_id = auth.uid()),
                                (SELECT created_at FROM public.profiles WHERE id = auth.uid()))
$$;

REVOKE EXECUTE ON FUNCTION public.send_message(text, uuid) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.delete_message(uuid) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.mark_chat_read() FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.set_chat_muted(boolean) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.chat_unread() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.send_message(text, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.delete_message(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.mark_chat_read() TO authenticated;
GRANT EXECUTE ON FUNCTION public.set_chat_muted(boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.chat_unread() TO authenticated;

-- ── Delivery ─────────────────────────────────────────────────────────────────

-- Every new or removed message goes out on the team's topic. The payload
-- carries what the bubble needs, so a listener never has to refetch.
CREATE OR REPLACE FUNCTION public.broadcast_message() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM realtime.send(
    jsonb_build_object(
      'id', NEW.id, 'client_id', NEW.client_id, 'sender_id', NEW.sender_id,
      'body', NEW.body, 'created_at', NEW.created_at, 'deleted_at', NEW.deleted_at),
    CASE WHEN TG_OP = 'INSERT' THEN 'message' ELSE 'update' END,
    'chat:' || NEW.club_id::text,
    true);
  RETURN NULL;
END $$;
CREATE TRIGGER broadcast_message AFTER INSERT OR UPDATE ON public.messages
  FOR EACH ROW EXECUTE FUNCTION public.broadcast_message();

-- Push to everyone else in the team who hasn't muted the chat.
CREATE OR REPLACE FUNCTION public.push_on_message() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_name text := (SELECT full_name FROM public.profiles WHERE id = NEW.sender_id);
BEGIN
  PERFORM public.push_to(
    ARRAY(SELECT p.id FROM public.profiles p
          LEFT JOIN public.chat_reads r ON r.profile_id = p.id
          WHERE p.club_id = NEW.club_id AND p.role = 'athlete' AND p.removed_at IS NULL
            AND p.id <> NEW.sender_id AND NOT coalesce(r.muted, false)),
    v_name, v_name,
    left(NEW.body, 140), left(NEW.body, 140),
    jsonb_build_object('screen', 'chat'));
  RETURN NULL;
END $$;
CREATE TRIGGER push_on_message AFTER INSERT ON public.messages
  FOR EACH ROW EXECUTE FUNCTION public.push_on_message();

-- now() is the transaction's start, so two messages in one transaction would
-- tie and could swap order. clock_timestamp() is the moment of the insert.
ALTER TABLE public.messages ALTER COLUMN created_at SET DEFAULT clock_timestamp();
