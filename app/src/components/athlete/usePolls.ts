/**
 * usePolls — the team's polls, for the signed-in player.
 *
 * One read: `polls_for_me()` (supabase/migrations/…_polls.sql) returns every
 * poll from the last 30 days with its options, your own vote, and the count per
 * option as it stands. Names come along only for a poll made open; for an
 * anonymous one the server never sends them, and no client can read anyone
 * else's vote row.
 *
 * Live: a vote anywhere in the team sends a `poll` event on the chat's channel
 * (`useChat`), and every phone asks again. The last vote ends the poll.
 *
 * Writes go through SECURITY DEFINER functions: create_poll, cast_vote,
 * end_poll, remove_poll. Voting is optimistic.
 */
import type { TFunction } from 'i18next';
import { useCallback, useEffect, useState } from 'react';
import { useAuth } from '../../context/AuthContext';
import { supabase } from '../../lib/supabase';
import { readCache, writeCache } from '../../utils/cache';

export interface PollOption {
  id: string;
  label: string;
  playerId: string | null;
  votes: number;
  /** Who picked it, first vote first. Null in an anonymous poll. */
  who: { id: string; name: string }[] | null;
}

export interface Poll {
  id: string;
  question: string;
  kind: 'text' | 'players';
  /** Fixed when the poll is made. */
  anonymous: boolean;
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
/** "Ends in 3 h". */
export function endsIn(iso: string, t: TFunction): string {
  const mins = Math.max(1, Math.round((new Date(iso).getTime() - Date.now()) / 60000));
  if (mins < 60) return t('polls.endsMinutes', { count: mins });
  const hours = Math.round(mins / 60);
  if (hours < 24) return t('polls.endsHours', { count: hours });
  return t('polls.endsDays', { count: Math.round(hours / 24) });
}

export function notifyPollsChanged() { listeners.forEach(fn => fn()); }

/** The same, for news from other phones: a rush of votes is one reload. */
let soon: ReturnType<typeof setTimeout> | null = null;
export function pollsChangedElsewhere() {
  if (soon) return;
  soon = setTimeout(() => { soon = null; notifyPollsChanged(); }, 300);
}

/** Home, Activities and the polls screen all ask at once; the server hears it once. */
let asking: Promise<Poll[] | null> | null = null;
function fetchPolls(): Promise<Poll[] | null> {
  asking ??= (async () => {
    const { data, error } = await supabase.rpc('polls_for_me');
    return error ? null : ((data ?? []) as Row[]).map(fromRow);
  })().catch(() => null);
  const mine = asking;
  // Only calls from the same moment share: a later one may follow a new vote.
  setTimeout(() => { if (asking === mine) asking = null; }, 0);
  return mine;
}

type Row = {
  id: string; question: string; kind: 'text' | 'players'; anonymous?: boolean; created_at: string; closes_at: string;
  open: boolean; mine: boolean; can_remove: boolean; creator: string | null; my_vote: string | null;
  voters: number; squad: number;
  options: { id: string; label: string; player_id: string | null; votes: number | null; who?: { id: string; name: string | null }[] | null }[] | null;
};

const fromRow = (r: Row): Poll => ({
  id: r.id, question: r.question, kind: r.kind, anonymous: r.anonymous !== false, createdAt: r.created_at, closesAt: r.closes_at,
  // The server said open when it answered; the clock may have moved on since.
  open: r.open && new Date(r.closes_at).getTime() > Date.now(),
  mine: r.mine, canRemove: r.can_remove, creator: r.creator, myVote: r.my_vote,
  voters: r.voters, squad: r.squad,
  options: (r.options ?? []).map(o => ({ id: o.id, label: o.label, playerId: o.player_id, votes: o.votes ?? 0,
    who: o.who?.map(w => ({ id: w.id, name: w.name ?? '—' })) ?? null })),
});

export function usePolls(isActive?: boolean) {
  const { profile } = useAuth();
  const [state, setState] = useState<State>(
    () => (profile && readCache<State>(profile.id, 'polls')) || { loaded: false, polls: [] },
  );

  const load = useCallback(async () => {
    if (!profile) return;
    const polls = await fetchPolls();
    // A failed refresh keeps what is on screen.
    setState(s => (polls ? { loaded: true, polls } : { ...s, loaded: true }));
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

  // Turn over to "ended" on the minute, with nobody touching anything.
  const nextEnd = Math.min(...state.polls.filter(p => p.open).map(p => Date.parse(p.closesAt)));
  useEffect(() => {
    const wait = nextEnd - Date.now() + 500;
    if (!(wait < 24 * 3600_000)) return;
    const timer = setTimeout(load, Math.max(500, wait));
    return () => clearTimeout(timer);
  }, [nextEnd, load]);

  /** Vote or change your vote. Shows at once; reloads if the server says no. */
  const vote = useCallback(async (pollId: string, optionId: string) => {
    setState(s => ({
      ...s,
      polls: s.polls.map(p => p.id !== pollId ? p : {
        ...p, myVote: optionId, voters: p.myVote ? p.voters : p.voters + 1,
        options: p.options.map(o => ({
          ...o,
          votes: o.votes + Number(o.id === optionId) - Number(o.id === p.myVote),
          who: o.who && profile
            ? [...o.who.filter(w => w.id !== profile.id), ...(o.id === optionId ? [{ id: profile.id, name: profile.full_name }] : [])]
            : null,
        })),
      }),
    }));
    const { error } = await supabase.rpc('cast_vote', { p_poll_id: pollId, p_option_id: optionId,
      p_open_ok: true }); // this version says so when names show
    if (error) { load(); return error.message; }
    notifyPollsChanged();
    return null;
  }, [load, profile]);

  /** Open polls you have not voted in — what Home counts. */
  const waiting = state.polls.filter(p => p.open && !p.myVote).length;

  return { ...state, waiting, reload: load, vote };
}
