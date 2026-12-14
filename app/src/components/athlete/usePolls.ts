/**
 * usePolls — the team's polls, for the signed-in player.
 *
 * One read: `polls_for_me()` (supabase/migrations/…_polls.sql) returns every
 * poll from the last 30 days with its options, your own vote, the turnout and —
 * only once a poll has closed — the count per option. Votes are anonymous by
 * construction: the client can never read anyone else's vote row.
 *
 * Writes go through SECURITY DEFINER functions: create_poll, cast_vote,
 * end_poll, remove_poll. Voting is optimistic.
 */
import { useCallback, useEffect, useState } from 'react';
import { useAuth } from '../../context/AuthContext';
import { supabase } from '../../lib/supabase';
import { readCache, writeCache } from '../../utils/cache';

export interface PollOption {
  id: string;
  label: string;
  playerId: string | null;
  /** Null while the poll is open — results are hidden until it closes. */
  votes: number | null;
}

export interface Poll {
  id: string;
  question: string;
  kind: 'text' | 'players';
  createdAt: string;
  closesAt: string;
  open: boolean;
  mine: boolean;
  canRemove: boolean;
  creator: string | null;
  myVote: string | null;
  voters: number;
  squad: number;
  options: PollOption[];
}

interface State { loaded: boolean; polls: Poll[] }

/** Every mounted usePolls reloads when one of them changes something. */
const listeners = new Set<() => void>();
export function notifyPollsChanged() { listeners.forEach(fn => fn()); }

type Row = {
  id: string; question: string; kind: 'text' | 'players'; created_at: string; closes_at: string;
  open: boolean; mine: boolean; can_remove: boolean; creator: string | null; my_vote: string | null;
  voters: number; squad: number;
  options: { id: string; label: string; player_id: string | null; votes: number | null }[] | null;
};

const fromRow = (r: Row): Poll => ({
  id: r.id, question: r.question, kind: r.kind, createdAt: r.created_at, closesAt: r.closes_at,
  // The server said open when it answered; the clock may have moved on since.
  open: r.open && new Date(r.closes_at).getTime() > Date.now(),
  mine: r.mine, canRemove: r.can_remove, creator: r.creator, myVote: r.my_vote,
  voters: r.voters, squad: r.squad,
  options: (r.options ?? []).map(o => ({ id: o.id, label: o.label, playerId: o.player_id, votes: o.votes })),
});

export function usePolls(isActive?: boolean) {
  const { profile } = useAuth();
  const [state, setState] = useState<State>(
    () => (profile && readCache<State>(profile.id, 'polls')) || { loaded: false, polls: [] },
  );

  const load = useCallback(async () => {
    if (!profile) return;
    const { data, error } = await supabase.rpc('polls_for_me');
    // A failed refresh keeps what is on screen.
    if (error) { setState(s => ({ ...s, loaded: true })); return; }
    setState({ loaded: true, polls: ((data ?? []) as Row[]).map(fromRow) });
  }, [profile?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { load(); }, [load]);
  useEffect(() => { if (isActive) load(); }, [isActive, load]);
  useEffect(() => {
    listeners.add(load);
    return () => { listeners.delete(load); };
  }, [load]);
  useEffect(() => {
    if (state.loaded && profile) writeCache(profile.id, 'polls', state);
  }, [state, profile?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  /** Vote or change your vote. Shows at once; reloads if the server says no. */
  const vote = useCallback(async (pollId: string, optionId: string) => {
    setState(s => ({
      ...s,
      polls: s.polls.map(p => p.id !== pollId ? p : {
        ...p, myVote: optionId, voters: p.myVote ? p.voters : p.voters + 1,
      }),
    }));
    const { error } = await supabase.rpc('cast_vote', { p_poll_id: pollId, p_option_id: optionId });
    if (error) { load(); return error.message; }
    notifyPollsChanged();
    return null;
  }, [load]);

  /** Open polls you have not voted in — what Home counts. */
  const waiting = state.polls.filter(p => p.open && !p.myVote).length;

  return { ...state, waiting, reload: load, vote };
}
