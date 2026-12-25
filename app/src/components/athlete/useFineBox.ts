/**
 * useFineBox — everything the fine box shows, for the signed-in player.
 *
 * Reads straight from the `fine_*` tables; RLS already limits every row to the
 * caller's club and hides the whole box from staff, so nothing here filters by
 * role. Writes other than reactions go through the SECURITY DEFINER functions
 * in `supabase/fine_box.sql` (give_fine, record_fine_payment, …).
 *
 * The numbers:
 * - **In the box** = payments in the open season.
 * - **You owe** = your fines − your payments across ALL seasons, so a reset
 *   never wipes a debt.
 * - **You have paid** = your payments in the open season.
 * - **Not everything is kr.** A fine can cost cakes or push-ups (`unit`). Those
 *   are never added to money: they have their own leaderboard, and are settled
 *   by the botsjef marking the fine done instead of by a payment.
 * - **Leaderboard** = every player in the team, ranked by fines this season.
 *   Players with none are in it too, last, so it doubles as the player list.
 *   What each still owes is on it as well: the squad sees that on purpose.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { useAuth } from '../../context/AuthContext';
import { supabase } from '../../lib/supabase';
import { readCache, writeCache } from '../../utils/cache';
import { matteAccent, type MatteAccent } from '../../utils/theme';

export const REACTIONS = ['😂', '💀', '🔥', '👏', '🤡'] as const;

/**
 * Hues a fine type can take when the botsjef has not picked one. Spread round
 * the wheel so neighbours differ; run through `matteAccent` so they sit in the
 * same clay family as Schedule's event colours.
 */
const FINE_HUES = ['#E5484D', '#F76B15', '#FFB224', '#46A758', '#12A594', '#0090FF', '#6E56CF', '#D6409F'];

/**
 * A fine type's colour: the one stored on the rule, or failing that one derived
 * from its id — stable across sessions and devices, so "Red card" is the same
 * colour for the whole squad before anyone chooses.
 */
export function fineAccent(id: string, color: string | null): MatteAccent {
  if (color) return matteAccent(color);
  let h = 0;
  for (const c of id) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return matteAccent(FINE_HUES[h % FINE_HUES.length]);
}
export type Reaction = (typeof REACTIONS)[number];

/**
 * Something outside the Fines tab changed the box — a fine given from the
 * sheet, for instance. The sheet is a separate route, so it cannot reach the
 * tab's state directly; every mounted useFineBox listens here and reloads.
 */
const listeners = new Set<() => void>();
export function notifyFineBoxChanged() {
  listeners.forEach(fn => fn());
}
/** Run `fn` on every such change. Returns the unsubscribe, for an effect. */
export function onFineBoxChanged(fn: () => void): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

/** How many recent fines the feed loads. */
const FEED_LIMIT = 40;

export interface FeedItem {
  id: string;
  who: string;
  what: string;
  amount: number;
  note: string | null;
  createdAt: string;
  counts: Partial<Record<Reaction, number>>;
  mine: Reaction | null;
  /** For `fineAccent`. Optional: a box cached before they existed still reads. */
  ruleId?: string;
  color?: string | null;
  /** Set when it is paid in something other than kr — see `Price`. */
  unit?: string | null;
  quantity?: number | null;
  doneAt?: string | null;
}

/** So many of something other than kr. */
export interface Tally { unit: string; count: number }

/** A row of the leaderboard. `amount` is this season's fines; `owed` spans all seasons. */
export interface PlayerRow { id: string; name: string; amount: number; owed?: number }

/**
 * One of your fines that is still outstanding.
 *
 * `fine_payments` records amounts, not settlements of particular fines — the
 * botsjef takes 200 kr, not "the red card". So which fines are unpaid is
 * derived: payments cover your oldest fines first, and what is left over is
 * this list. `amount` is what remains of that fine, so the list always adds up
 * to `owed` and the screen cannot contradict the box.
 */
export interface UnpaidFine {
  id: string;
  name: string;
  /** What is still outstanding on it — less than the fine where one is part-paid. */
  amount: number;
  note: string | null;
  createdAt: string;
  /** For `fineAccent`, so a fine wears the same colour it had when it was given. */
  ruleId: string;
  color: string | null;
}

export interface FineBox {
  loaded: boolean;
  /** The club has a botsjef at all. Without one nothing gets fined. */
  hasManager: boolean;
  isFineManager: boolean;
  /** The botsjef's name — who a player is paying. Null when nobody runs it. */
  managerName: string | null;
  total: number;
  goal: { label: string | null; amount: number } | null;
  owed: number;
  paid: number;
  leaderboard: PlayerRow[];
  /**
   * The same table for everything that is not kr, one per word the team has
   * fined in this season. `amount` and `owed` count that thing. Optional, like
   * `myThings`, so a box cached before they existed still reads.
   */
  boards?: { unit: string; rows: PlayerRow[] }[];
  /** What you still owe apart from kr. */
  myThings?: Tally[];
  feed: FeedItem[];
  /** Oldest first — what "Betal nå" offers to settle. */
  unpaid: UnpaidFine[];
  /** Where players send money in Vipps: the botsjef's 8-digit number, if set. */
  vippsNumber: string | null;
  /** Your "I've paid" that the botsjef has not answered yet. */
  myClaim: { id: string; amount: number } | null;
  /** For the botsjef: every unanswered "I've paid" in the club, oldest first. */
  claims: PaymentClaim[];
  /**
   * For the botsjef: what each player owes, across all seasons like `owed`,
   * most first. Optional so a box cached before it existed still reads.
   */
  debts?: Debt[];
}

export interface Debt { id: string; name: string; owed: number }

export interface PaymentClaim {
  id: string;
  athleteId: string;
  who: string;
  amount: number;
  createdAt: string;
}

const EMPTY: FineBox = {
  loaded: false, hasManager: false, isFineManager: false, managerName: null,
  total: 0, goal: null, owed: 0, paid: 0, leaderboard: [], feed: [], unpaid: [],
  vippsNumber: null, myClaim: null, claims: [],
};

const sum = (rows: { amount: number }[] | null | undefined) =>
  (rows ?? []).reduce((acc, r) => acc + r.amount, 0);

export type RuleRef = { color: string | null };
type MyFineRow = {
  id: string; name: string; amount: number; note: string | null;
  created_at: string; rule_id: string | null;
  // PostgREST returns one object for a to-one embed; supabase-js infers an
  // array from the select string alone. Accept either and read it safely.
  rule: RuleRef | RuleRef[] | null;
};

export const ruleColor = (r: MyFineRow['rule']): string | null =>
  (Array.isArray(r) ? r[0]?.color : r?.color) ?? null;

/**
 * What is left after `paid` has been applied to the fines oldest first.
 *
 * A part-paid fine keeps its place in the list with only its remainder, so the
 * amounts always sum to what the box says you owe.
 */
function outstanding(fines: MyFineRow[], paid: number): UnpaidFine[] {
  let left = paid;
  const out: UnpaidFine[] = [];
  for (const f of fines) {
    if (left >= f.amount) { left -= f.amount; continue; }
    out.push({
      id: f.id,
      name: f.name,
      amount: f.amount - left,
      note: f.note,
      createdAt: f.created_at,
      // Falls back to the fine's own id, which `fineAccent` hashes the same way.
      ruleId: f.rule_id ?? f.id,
      color: ruleColor(f.rule),
    });
    left = 0;
  }
  return out;
}

/**
 * A load that failed keeps what is already on screen — usually last session's
 * box, from the cache — instead of replacing it with zeros. It still counts as
 * loaded, so a first load that fails ends the wait rather than spinning.
 */
const keep = (prev: FineBox): FineBox => (prev.loaded ? prev : { ...prev, loaded: true });

export function useFineBox(isActive?: boolean) {
  const { profile } = useAuth();
  // Last session's box, so the tab opens on it instead of waiting.
  const [box, setBox] = useState<FineBox>(
    () => (profile && readCache<FineBox>(profile.id, 'fines')) || EMPTY,
  );

  const load = useCallback(async () => {
    if (!profile) return;
    if (!profile.club_id) {
      setBox({ ...EMPTY, loaded: true });
      return;
    }
    const club = profile.club_id;
    const me = profile.id;

    const [clubRes, seasonRes, membersRes, myFinesRes, myPaysRes, claimsRes, allFines, allPays] = await Promise.all([
      supabase.from('clubs').select('fine_manager_id, fine_vipps_number').eq('id', club).maybeSingle(),
      supabase.from('fine_seasons').select('id, goal_amount, goal_label')
        .eq('club_id', club).is('ended_at', null).maybeSingle(),
      supabase.from('profiles').select('id, full_name, removed_at').eq('club_id', club).eq('role', 'athlete'),
      // Every fine of mine, any season: a debt outlives a reset. Oldest first,
      // because that is the order payments settle them in.
      supabase.from('fines')
        .select('id, name, amount, note, created_at, rule_id, rule:fine_rules(color)')
        .eq('athlete_id', me).is('voided_at', null).is('unit', null)
        .order('created_at', { ascending: true }),
      supabase.from('fine_payments').select('amount').eq('athlete_id', me),
      // RLS returns only your own claims — or the whole club's to the botsjef.
      supabase.from('fine_payment_claims').select('id, athlete_id, amount, created_at')
        .eq('status', 'pending').order('created_at', { ascending: true }),
      // Everyone's fines and payments across all seasons: what each player owes.
      supabase.from('fines').select('athlete_id, amount, unit, quantity, done_at').eq('club_id', club).is('voided_at', null),
      supabase.from('fine_payments').select('athlete_id, amount').eq('club_id', club),
    ]);
    if ([clubRes, seasonRes, membersRes, myFinesRes, myPaysRes, claimsRes, allFines, allPays].some(r => r.error)) {
      setBox(keep);
      return;
    }

    type Member = { id: string; full_name: string | null; removed_at: string | null };
    const members = (membersRes.data ?? []) as Member[];
    const names = new Map<string, string>(members.map(p => [p.id, p.full_name ?? 'Unknown']));
    const clubRow = clubRes.data as { fine_manager_id: string | null; fine_vipps_number: string | null } | null;
    const manager = clubRow?.fine_manager_id ?? null;
    type ClaimRow = { id: string; athlete_id: string; amount: number; created_at: string };
    const claimRows = (claimsRes.data ?? []) as ClaimRow[];
    const mine = claimRows.find(c => c.athlete_id === me);
    const payments: Pick<FineBox, 'vippsNumber' | 'myClaim' | 'claims' | 'debts'> = {
      vippsNumber: clubRow?.fine_vipps_number ?? null,
      myClaim: mine ? { id: mine.id, amount: mine.amount } : null,
      claims: manager === me
        ? claimRows.map(c => ({
            id: c.id, athleteId: c.athlete_id, who: names.get(c.athlete_id) ?? 'Unknown',
            amount: c.amount, createdAt: c.created_at,
          }))
        : [],
    };
    type Sum = { athlete_id: string; amount: number };
    type Counted = Sum & { unit: string | null; quantity: number | null; done_at: string | null };
    const balance = new Map<string, number>();
    /** What is not done yet, by unit and then by player. */
    const open = new Map<string, Map<string, number>>();
    for (const f of (allFines.data ?? []) as Counted[]) {
      if (f.unit) {
        if (f.done_at) continue;
        const of = open.get(f.unit) ?? new Map<string, number>();
        open.set(f.unit, of.set(f.athlete_id, (of.get(f.athlete_id) ?? 0) + (f.quantity ?? 0)));
        continue;
      }
      balance.set(f.athlete_id, (balance.get(f.athlete_id) ?? 0) + f.amount);
    }
    for (const p of (allPays.data ?? []) as Sum[]) {
      balance.set(p.athlete_id, (balance.get(p.athlete_id) ?? 0) - p.amount);
    }
    const owes = (id: string) => Math.max(0, balance.get(id) ?? 0);

    const myThings: Tally[] = [...open]
      .map(([unit, of]) => ({ unit, count: of.get(me) ?? 0 }))
      .filter(x => x.count > 0);

    // "Register payment" lists who owes, for the botsjef only.
    const debts: Debt[] = manager === me
      ? [...names].map(([id, name]) => ({ id, name, owed: owes(id) }))
          .filter(d => d.owed > 0)
          .sort((a, b) => b.owed - a.owed)
      : [];

    /**
     * Every player, most fined first, then by name. Someone who has left stays
     * only while they have fines this season: their fines still count in it.
     */
    const rank = (fined: Map<string, number>, left: (id: string) => number = owes): PlayerRow[] => {
      const ids = new Set([...members.filter(m => !m.removed_at).map(m => m.id), ...fined.keys()]);
      return [...ids]
        .map(id => ({ id, name: names.get(id) ?? 'Former player', amount: fined.get(id) ?? 0, owed: left(id) }))
        .sort((a, b) => b.amount - a.amount || a.name.localeCompare(b.name));
    };
    payments.debts = debts;

    const season = seasonRes.data as { id: string; goal_amount: number | null; goal_label: string | null } | null;
    const myFines = (myFinesRes.data ?? []) as MyFineRow[];
    const owed = Math.max(0, sum(myFines) - sum(myPaysRes.data));
    const unpaid = outstanding(myFines, sum(myPaysRes.data));

    // No open season yet means nothing has happened in this box: no fines, no
    // payments. The first fine or payment opens one.
    if (!season) {
      setBox({
        ...EMPTY, loaded: true, hasManager: !!manager, isFineManager: manager === me,
        managerName: manager ? names.get(manager) ?? null : null, owed, unpaid,
        leaderboard: rank(new Map()), myThings, ...payments,
      });
      return;
    }

    const [finesRes, paysRes] = await Promise.all([
      // Reactions ride along on the fines rather than following in a third
      // round trip once the feed's ids are known. That fetches them for the
      // whole season, not just the feed — a few bytes each, against ~130ms.
      supabase.from('fines')
        .select('id, athlete_id, name, amount, note, created_at, unit, quantity, done_at, rule_id, rule:fine_rules(color), fine_reactions(profile_id, emoji)')
        .eq('season_id', season.id).is('voided_at', null)
        .order('created_at', { ascending: false }),
      supabase.from('fine_payments').select('athlete_id, amount').eq('season_id', season.id),
    ]);
    if (finesRes.error || paysRes.error) {
      setBox(keep);
      return;
    }

    type ReactionRow = { profile_id: string; emoji: Reaction };
    type FineRow = {
      id: string; athlete_id: string; name: string; amount: number; note: string | null; created_at: string;
      unit: string | null; quantity: number | null; done_at: string | null;
      rule_id: string | null; rule: MyFineRow['rule'];
      fine_reactions: ReactionRow[] | null;
    };
    const fines = (finesRes.data ?? []) as FineRow[];
    const pays = (paysRes.data ?? []) as { athlete_id: string; amount: number }[];

    const perPlayer = new Map<string, number>();
    const perUnit = new Map<string, Map<string, number>>();
    for (const f of fines) {
      if (f.unit) {
        const of = perUnit.get(f.unit) ?? new Map<string, number>();
        perUnit.set(f.unit, of.set(f.athlete_id, (of.get(f.athlete_id) ?? 0) + (f.quantity ?? 0)));
      } else {
        perPlayer.set(f.athlete_id, (perPlayer.get(f.athlete_id) ?? 0) + f.amount);
      }
    }
    // `fines` is newest first, so the thing fined in last comes first.
    const boards = [...perUnit].map(([unit, of]) => ({
      unit, rows: rank(of, id => open.get(unit)?.get(id) ?? 0),
    }));
    const leaderboard = rank(perPlayer);

    const feed: FeedItem[] = fines.slice(0, FEED_LIMIT).map(f => {
      const counts: Partial<Record<Reaction, number>> = {};
      let mine: Reaction | null = null;
      for (const r of f.fine_reactions ?? []) {
        counts[r.emoji] = (counts[r.emoji] ?? 0) + 1;
        if (r.profile_id === me) mine = r.emoji;
      }
      return {
        id: f.id, who: names.get(f.athlete_id) ?? 'Former player', what: f.name,
        amount: f.amount, note: f.note, createdAt: f.created_at, counts, mine,
        ruleId: f.rule_id ?? f.id, color: ruleColor(f.rule),
        unit: f.unit, quantity: f.quantity, doneAt: f.done_at,
      };
    });

    setBox({
      loaded: true,
      hasManager: !!manager,
      isFineManager: manager === me,
      managerName: manager ? names.get(manager) ?? null : null,
      total: sum(pays),
      goal: season.goal_amount ? { label: season.goal_label, amount: season.goal_amount } : null,
      owed,
      unpaid,
      paid: sum(pays.filter(p => p.athlete_id === me)),
      leaderboard,
      boards,
      myThings,
      feed,
      ...payments,
    });
  }, [profile?.club_id, profile?.id]);

  // Load on mount even while the tab is hidden: HomeScreen mounts every tab in
  // the background after launch precisely so the first visit finds its data
  // waiting. Gating this on `isActive` skipped that, and Fines opened on "0 kr"
  // for ~400ms. After mount, reload each time the tab comes back into view.
  const mounted = useRef(false);
  useEffect(() => {
    if (!mounted.current) { mounted.current = true; load(); return; }
    if (isActive) load();
  }, [isActive, load]);

  // Whatever is on screen is what the next launch opens on — reactions
  // included, since those change the box without a reload.
  useEffect(() => {
    if (box.loaded && profile) writeCache(profile.id, 'fines', box);
  }, [box, profile?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    listeners.add(load);
    return () => { listeners.delete(load); };
  }, [load]);

  /**
   * Tap an emoji: set it, swap to it, or take it back if it was already yours.
   * Optimistic — the feed changes under the finger, then the write catches up;
   * if the write fails the box is reloaded so it never shows a lie for long.
   *
   * `current` is passed in rather than read from state: a setState updater runs
   * later, during render, so a flag set inside one is not there yet when the
   * write below needs to know whether this tap adds or removes.
   */
  const react = useCallback(async (fineId: string, emoji: Reaction, current: Reaction | null) => {
    if (!profile) return;
    const removing = current === emoji;

    setBox(prev => ({
      ...prev,
      feed: prev.feed.map(f => {
        if (f.id !== fineId) return f;
        const counts = { ...f.counts };
        if (current) counts[current] = Math.max(0, (counts[current] ?? 1) - 1);
        if (!removing) counts[emoji] = (counts[emoji] ?? 0) + 1;
        return { ...f, counts, mine: removing ? null : emoji };
      }),
    }));

    const { error } = removing
      ? await supabase.from('fine_reactions').delete().eq('fine_id', fineId).eq('profile_id', profile.id)
      : await supabase.from('fine_reactions').upsert(
          { fine_id: fineId, profile_id: profile.id, emoji },
          { onConflict: 'fine_id,profile_id' },
        );
    if (error) load();
  }, [profile, load]);

  return { box, reload: load, react };
}
