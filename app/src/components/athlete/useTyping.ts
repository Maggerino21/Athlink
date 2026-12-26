/**
 * useTyping — who is typing in the team chat right now.
 *
 * Phone to phone over Realtime on `typing:<club_id>`; nothing is stored. A
 * phone says "typing" at most every few seconds while the words change, and the
 * others forget it if it goes quiet, so a phone that dies mid-word does not
 * type for ever. Someone's message arriving ends their typing: the bubble turns
 * into the message, with no gap between the two.
 *
 * Lives in ChatSection rather than useChat: useChat's state redraws every tab.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { RealtimeChannel } from '@supabase/supabase-js';
import { useAuth } from '../../context/AuthContext';
import { supabase } from '../../lib/supabase';
import type { ChatMessage } from './useChat';

const SAY_EVERY_MS = 2500;
const FORGET_MS = 6000;

export function useTyping(newest: ChatMessage | undefined) {
  const { profile } = useAuth();
  const club = profile?.club_id ?? null;
  const me = profile?.id ?? null;
  const [who, setWho] = useState<string[]>([]);
  const channel = useRef<RealtimeChannel | null>(null);
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  /** When this phone last said it was typing; 0 when it is not. */
  const said = useRef(0);

  const forget = useCallback((id: string) => {
    clearTimeout(timers.current.get(id));
    timers.current.delete(id);
    setWho(prev => (prev.includes(id) ? prev.filter(x => x !== id) : prev));
  }, []);

  useEffect(() => {
    if (!club || !me) return;
    const running = timers.current;
    let cancelled = false;
    (async () => {
      await supabase.realtime.setAuth();
      if (cancelled) return;
      channel.current = supabase.channel(`typing:${club}`, { config: { private: true } })
        .on('broadcast', { event: 'typing' }, ({ payload }) => {
          const { id, on } = payload as { id: string; on: boolean };
          if (!id || id === me) return;
          if (!on) { forget(id); return; }
          clearTimeout(running.get(id));
          running.set(id, setTimeout(() => forget(id), FORGET_MS));
          setWho(prev => (prev.includes(id) ? prev : [...prev, id]));
        })
        .subscribe((status, err) => {
          if (__DEV__) console.log('[typing] channel', status, err?.message ?? '');
        });
    })();
    return () => {
      cancelled = true;
      if (channel.current) supabase.removeChannel(channel.current);
      channel.current = null;
      running.forEach(clearTimeout);
      running.clear();
      setWho([]);
    };
  }, [club, me, forget]);

  const newestId = newest?.id;
  const sender = newest?.senderId;
  useEffect(() => { if (sender) forget(sender); }, [newestId, sender, forget]);

  /** The words in the composer changed. */
  const typed = useCallback((text: string) => {
    const on = !!text.trim();
    const now = Date.now();
    if (on ? now - said.current < SAY_EVERY_MS : !said.current) return;
    said.current = on ? now : 0;
    // Only over the live channel: before it is joined, `send` would fall back
    // to a web request, and this is not worth one.
    if (channel.current?.state !== 'joined') return;
    channel.current.send({ type: 'broadcast', event: 'typing', payload: { id: me, on } }).catch(() => {});
  }, [me]);

  /** Sent: the message itself tells the others that the typing is over. */
  const sent = useCallback(() => { said.current = 0; }, []);

  return { who, typed, sent };
}
