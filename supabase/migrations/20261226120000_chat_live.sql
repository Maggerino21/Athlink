-- Chatting live: who is typing, and notifications that say what they are.

-- "Emil is typing" goes phone to phone on its own topic, `typing:<club_id>`.
-- Players may send there and nowhere else: on `chat:` only the database speaks,
-- so nobody can fake a message.
CREATE POLICY "Players see who is typing" ON realtime.messages
  FOR SELECT TO authenticated
  USING (realtime.messages.extension = 'broadcast'
    AND realtime.topic() = 'typing:' || public.user_club_id()::text
    AND public.user_role() = 'athlete');
CREATE POLICY "Players say they are typing" ON realtime.messages
  FOR INSERT TO authenticated
  WITH CHECK (realtime.messages.extension = 'broadcast'
    AND realtime.topic() = 'typing:' || public.user_club_id()::text
    AND public.user_role() = 'athlete');

-- `kind` lets an open app keep a chat message quiet and still show a report,
-- which opens the same tab.
DO $do$
DECLARE
  f record; v_old text := 'jsonb_build_object(''screen'', ''chat'')'; v_def text;
BEGIN
  FOR f IN SELECT * FROM (VALUES
    ('public.push_on_message()',  'jsonb_build_object(''screen'', ''chat'', ''kind'', ''message'', ''message_id'', NEW.id)'),
    ('public.push_on_reaction()', 'jsonb_build_object(''screen'', ''chat'', ''kind'', ''reaction'')')) v(fn, new)
  LOOP
    v_def := pg_get_functiondef(f.fn::regprocedure);
    IF (length(v_def) - length(replace(v_def, v_old, ''))) / length(v_old) <> 1 THEN
      RAISE EXCEPTION '% is not what this migration expects', f.fn;
    END IF;
    EXECUTE replace(v_def, v_old, f.new);
  END LOOP;
END $do$;
