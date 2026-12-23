-- ════════════════════════════════════════════════════════════════════════════
-- Emoji reactions on chat messages.
--
-- One reaction per person per message, from a small fixed set (kept in step
-- with CHAT_REACTIONS in app/src/components/athlete/useChat.ts). Written only
-- through set_message_reaction(). Delivered like messages are: a trigger sends
-- a 'reaction' broadcast on the team's private chat topic; older app versions
-- ignore the event. A reaction sends no push notification.
-- ════════════════════════════════════════════════════════════════════════════

CREATE TABLE public.message_reactions (
  message_id  uuid NOT NULL REFERENCES public.messages(id) ON DELETE CASCADE,
  profile_id  uuid NOT NULL REFERENCES public.profiles(id),
  -- Carried here so the trigger can address the topic without a lookup.
  club_id     uuid NOT NULL REFERENCES public.clubs(id) ON DELETE CASCADE,
  emoji       text NOT NULL CHECK (emoji IN ('👍', '❤️', '😂', '🔥', '👏', '💀')),
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (message_id, profile_id)
);
CREATE INDEX message_reactions_profile ON public.message_reactions (profile_id);

ALTER TABLE public.message_reactions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.message_reactions FROM anon, authenticated;
GRANT SELECT ON public.message_reactions TO authenticated;
CREATE POLICY "Players read reactions in their team chat" ON public.message_reactions
  FOR SELECT TO authenticated
  USING (club_id = public.user_club_id() AND public.user_role() = 'athlete');

-- Set, swap, or (null) take back your own reaction.
CREATE OR REPLACE FUNCTION public.set_message_reaction(p_message_id uuid, p_emoji text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_club uuid := public.user_club_id();
BEGIN
  IF v_club IS NULL OR public.user_role() IS DISTINCT FROM 'athlete' THEN
    RAISE EXCEPTION 'Only players can react in the team chat';
  END IF;
  IF p_emoji IS NULL THEN
    DELETE FROM public.message_reactions WHERE message_id = p_message_id AND profile_id = auth.uid();
    RETURN;
  END IF;
  PERFORM 1 FROM public.messages
   WHERE id = p_message_id AND club_id = v_club AND deleted_at IS NULL FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'This message is gone'; END IF;
  INSERT INTO public.message_reactions (message_id, profile_id, club_id, emoji)
  VALUES (p_message_id, auth.uid(), v_club, p_emoji)
  ON CONFLICT (message_id, profile_id) DO UPDATE SET emoji = EXCLUDED.emoji, created_at = now();
END $$;

CREATE OR REPLACE FUNCTION public.broadcast_reaction() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r public.message_reactions;
BEGIN
  IF TG_OP = 'DELETE' THEN r := OLD; r.emoji := NULL; ELSE r := NEW; END IF;
  PERFORM realtime.send(
    jsonb_build_object('message_id', r.message_id, 'profile_id', r.profile_id, 'emoji', r.emoji),
    'reaction', 'chat:' || r.club_id::text, true);
  RETURN NULL;
END $$;
CREATE TRIGGER broadcast_reaction AFTER INSERT OR UPDATE OR DELETE ON public.message_reactions
  FOR EACH ROW EXECUTE FUNCTION public.broadcast_reaction();

-- A removed message takes its reactions with it.
CREATE OR REPLACE FUNCTION public.drop_reactions() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  DELETE FROM public.message_reactions WHERE message_id = NEW.id;
  RETURN NULL;
END $$;
CREATE TRIGGER drop_reactions AFTER UPDATE OF deleted_at ON public.messages
  FOR EACH ROW WHEN (OLD.deleted_at IS NULL AND NEW.deleted_at IS NOT NULL)
  EXECUTE FUNCTION public.drop_reactions();

REVOKE ALL ON FUNCTION public.set_message_reaction(uuid, text), public.broadcast_reaction(),
  public.drop_reactions() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_message_reaction(uuid, text) TO authenticated;

-- Deleting an account takes your reactions too. Unchanged but for that line.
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
  DELETE FROM public.message_reactions   WHERE profile_id = p_user;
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
