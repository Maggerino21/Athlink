/**
 * HomeSection — the athlete home.
 *
 * Rebuilt 2026-09-20 after a reference Magne liked, and it reads top to bottom
 * as one sentence about the day:
 *
 * - **The light hangs from the top** and is gone by half way down — see
 *   `HomeBackdrop`, which lives in `AthleteFrame` so it covers the header too.
 * - **In the light, whatever happens next**, set large. When that is an event,
 *   the next match sits above it as one small line; when it is the match, the
 *   match is the headline and is not said twice. Most teams only have matches —
 *   events cannot be added from the phone.
 * - **Under it, the rest of that day's matches**, one line each: a cup day has
 *   seven or more. A match gives up its place ten minutes after kick-off and the
 *   next one moves up, with nobody touching anything (`useMinute`).
 * - **Open polls**, up to three, the ones you have not voted in first. Vote from
 *   here; with none open there is nothing here at all.
 * - **Where it turns dark, a section headline** in Schedule's and the fine
 *   box's face, then **boxes of different sizes** — a tall one beside two
 *   stacked — in Schedule's greys. No colour: Schedule's day cards do not use
 *   any either, and Home had a dot per tile for three categories nobody sorts by.
 *
 * Data: fixtures must filter `suppressed_at IS NULL`, and squad-wide events can
 * only be resolved by `visible_events_for_me` — an athlete cannot distinguish
 * "unassigned" from "assigned to someone else" under RLS.
 */
import React, { useCallback, useEffect, useState } from 'react';
import { onCalendarChanged } from '../../../utils/calendarBus';
import { View, Text, StyleSheet, ScrollView, RefreshControl } from 'react-native';
import Animated, { FadeIn, FadeOut, LinearTransition } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useAuth } from '../../../context/AuthContext';
import { supabase } from '../../../lib/supabase';
import { readCache, writeCache } from '../../../utils/cache';
import Reveal from '../../ui/Reveal';
import PressableScale from '../../ui/PressableScale';
import Crest from '../../ui/Crest';
import type { AthleteStackParamList } from '../../../navigation/RootNavigator';
import { useFineBox } from '../useFineBox';
import { Ionicons } from '@expo/vector-icons';
import { usePolls, endsIn, type Poll } from '../usePolls';
import { SURFACE, TEXT, RADIUS } from '../../../utils/tokens';
import { DISPLAY_FONT, THIN_FONT, LIGHT_FONT, UI_FONT, UI_FONT_REGULAR } from '../../../utils/type';
import { time as localTime } from '../../../utils/format';

/** Schedule's gutter. */
const PAD = 8;
/** Between boxes. */
const GAP = 8;
/** Inside a box, text sits this far from the edge. */
const BOX_PAD_X = 18;
/** One left edge for every line of text on Home, boxes included. */
const TEXT_INSET = PAD + BOX_PAD_X;
/** The least dark room between the headline and the section below it. */
const DARK_ROOM = 28;
/** The boxes' block. A tall one beside two stacked, as in the reference. */
const BENTO_H = 232;

/** The tab bar floats over content: 49pt of bar plus the home-indicator inset. */
const TAB_BAR = 49;
const BOTTOM_GAP = 12;

/** More open polls than this, and the rest are behind "+2 more". */
const POLLS_SHOWN = 3;

/** How long a match stays the next one after its kick-off. */
const STAYS_MS = 10 * 60_000;
/** Is this match still to be shown at `now`? */
const matchAhead = (m: { match_date: string }, now: number) => new Date(m.match_date).getTime() + STAYS_MS > now;

/** The time to the minute, while the tab is in view. Redraws once a minute at most. */
function useMinute(on: boolean): number {
  const read = () => Math.floor(Date.now() / 60_000) * 60_000;
  const [minute, setMinute] = useState(read);
  useEffect(() => {
    if (!on) return;
    setMinute(read());
    const timer = setInterval(() => setMinute(read()), 5000);
    return () => clearInterval(timer);
  }, [on]);
  return minute;
}

interface NextMatch {
  id: string;
  opponent: string;
  match_date: string;
  is_home: boolean | null;
  opponent_logo_url: string | null;
  location: string | null;
  /** The team's own comment. Absent in a cache from before it was read. */
  notes?: string | null;
}

interface UpcomingEvent {
  id: string;
  type: string;
  title: string;
  event_date: string;
  location: string | null;
}

/** What Home keeps between sessions — see `utils/cache`. */
interface HomeCache {
  matches: NextMatch[];
  events: UpcomingEvent[];
}

/**
 * Last session's Home, minus whatever has happened since. A match that kicked
 * off yesterday must not open today's app as "Match today" while the refresh is
 * still on its way.
 */
function fromCache(userId: string | undefined): HomeCache | undefined {
  const c = userId ? readCache<HomeCache>(userId, 'home') : undefined;
  // `matches` replaced a single `nextMatch`; an older cache is no use.
  if (!c?.matches) return undefined;
  const now = Date.now();
  const ahead = (iso: string) => new Date(iso).getTime() >= now;
  return {
    matches: c.matches.filter(m => matchAhead(m, now)),
    events: c.events.filter(e => ahead(e.event_date)),
  };
}

export default function HomeSection({ isActive, onOpenFines }: { isActive?: boolean; onOpenFines: () => void }) {
  const { t } = useTranslation();
  const { profile } = useAuth();
  const insets = useSafeAreaInsets();
  const [cached] = useState(() => fromCache(profile?.id));
  const [allMatches, setMatches] = useState<NextMatch[]>(cached?.matches ?? []);
  const now = useMinute(isActive !== false);
  const [events, setEvents] = useState<UpcomingEvent[]>(cached?.events ?? []);
  // What you owe the box. Its own load and cache too, so Home never waits on
  // it — the card says nothing until the number is real.
  const { box: fineBox } = useFineBox(isActive);
  const owedThing = fineBox.owed === 0 ? fineBox.myThings?.[0] : undefined;
  // Open polls you have not voted in. The To do tile (parked staff tasks and
  // feedback) gave way to this; Schedule still shows tasks on their day.
  const polls = usePolls(isActive);
  const { reload: reloadPolls } = polls;
  const navigation = useNavigation<NativeStackNavigationProp<AthleteStackParamList>>();
  /** Nothing below the header is drawn until this — see `Reveal`. */
  const [loaded, setLoaded] = useState(!!cached);
  const [refreshing, setRefreshing] = useState(false);

  const fetchData = useCallback(async () => {
    if (!profile) return;
    try {
      const [matchRes, eventsRes] = await Promise.all([
        profile.club_id
          ? supabase
              .from('matches')
              .select('id, opponent, match_date, is_home, opponent_logo_url, location, notes')
              .eq('club_id', profile.club_id)
              .eq('status', 'upcoming')
              // Fixtures a coach removed are hidden, not deleted — a real DELETE
              // would be undone by the next provider sync. Every read must filter.
              .is('suppressed_at', null)
              .gt('match_date', new Date(Date.now() - STAYS_MS).toISOString())
              .order('match_date', { ascending: true })
              // More than one: a cup day has several, and all of them show.
              .limit(30)
          : Promise.resolve({ data: [], error: null }),

        // Squad-wide events have NO event_assignments rows, and RLS only lets an
        // athlete read their own — so filtering client-side by assignment hides
        // every event meant for the whole squad. Resolved server-side instead.
        (async () => {
          const from = new Date();
          const to = new Date();
          to.setDate(to.getDate() + 21);
          const { data, error } = await supabase.rpc('visible_events_for_me', {
            p_from: from.toISOString(),
            p_to: to.toISOString(),
          });
          return { data, error };
        })(),
      ]);

      // A refresh that failed — offline, a dropped connection — must not replace
      // a good screen (usually last session's, from the cache) with zeros.
      if (matchRes.error || eventsRes.error) return;

      const upcoming = (matchRes.data as NextMatch[]) ?? [];
      // The RPC does not promise an order, and "next up" is whatever sorts first.
      // Unsorted, a recovery session two days out was shown as next while two
      // events were still to come today.
      const list = ((eventsRes.data as UpcomingEvent[]) ?? [])
        .slice()
        .sort((a, b) => a.event_date.localeCompare(b.event_date));
      setMatches(upcoming);
      setEvents(list);
      writeCache(profile.id, 'home', { matches: upcoming, events: list } satisfies HomeCache);
    } finally {
      // Even a failed first load has to end the wait, or the tab spins forever.
      setLoaded(true);
    }
  }, [profile]);

  // On mount and each time the tab comes back into view. This used to be two
  // effects that both fired on mount, so every launch queried Home twice.
  useEffect(() => { if (isActive !== false) fetchData(); }, [isActive, fetchData]);
  // A match added or changed from Schedule: the next one may have moved.
  useEffect(() => onCalendarChanged(() => { fetchData(); }), [fetchData]);

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await Promise.all([fetchData(), reloadPolls()]);
    setRefreshing(false);
  }, [fetchData, reloadPolls]);

  // ── Derived ────────────────────────────────────────────────────────────────

  const matches = allMatches.filter(m => matchAhead(m, now));
  const match = matches[0] ?? null;
  const event = events[0] ?? null;
  const matchLeads = !!match && (!event || match.match_date <= event.event_date);
  const lead = matchLeads
    ? { title: matchTitle(match, t), iso: match.match_date, location: match.location, note: match.notes?.trim() || null }
    : event
      ? { title: event.title, iso: event.event_date, location: event.location, note: null }
      : null;

  const matchDays = match ? calendarDaysUntil(match.match_date) : 0;
  const thatDay = matches.filter(m => calendarDaysUntil(m.match_date) === matchDays);
  // Under a match: the others that day. Under an event on a matchday: all of
  // them, in place of the one small line above it.
  const eventOnMatchday = !matchLeads && !!event && !!match && calendarDaysUntil(event.event_date) === matchDays;
  const then = matchLeads ? thatDay.slice(1) : eventOnMatchday ? thatDay : [];

  // On every line or on none: a gap would read as "nobody knows where".
  const places = then.some(m => m.location !== lead?.location);

  /** What is still to come today, matches and events together, in order. */
  const todayList = [
    // Away takes Schedule's shorter wording here: the box is narrow, and the
    // opponent is the part that must not be cut off.
    ...matches.map(m => ({
      id: m.id, iso: m.match_date,
      title: m.is_home === false ? t('schedule.awayVs', { opponent: m.opponent }) : matchTitle(m, t),
    })),
    ...events.map(e => ({ id: e.id, title: e.title, iso: e.event_date })),
  ]
    .filter(x => calendarDaysUntil(x.iso) === 0)
    .sort((a, b) => new Date(a.iso).getTime() - new Date(b.iso).getTime())
    .map(x => ({ id: x.id, title: x.title, time: startTime(x.iso) }));
  const todayCount = todayList.length;
  const pollCount = polls.waiting;
  const openPolls = polls.polls.filter(p => p.open).sort((a, b) => Number(!!a.myVote) - Number(!!b.myVote));

  const bottom = insets.bottom + TAB_BAR + BOTTOM_GAP;

  return (
    <View style={styles.root}>
      {/* Both halves, so no figure arrives after the rest. The light behind all
          of this is `HomeBackdrop`, in the frame. */}
      <Reveal ready={loaded && polls.loaded}>
        <ScrollView
          showsVerticalScrollIndicator={false}
          contentContainerStyle={[styles.scroll, { paddingBottom: bottom }]}
          refreshControl={
            <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={TEXT.tertiary} />
          }
        >
          <View style={styles.lead}>
            {event && !matchLeads && !eventOnMatchday ? <MatchLine match={match} t={t} /> : null}

            {/* Keyed, so the next one fades in when it takes over. */}
            <Animated.View key={lead ? lead.title + lead.iso : 'none'} entering={FadeIn.duration(320)}>
              <Text style={styles.headline} numberOfLines={2}>
                {lead ? lead.title : t('home.nothingPlanned')}
              </Text>
              {lead ? (
                <Text style={styles.headlineMeta} numberOfLines={1}>
                  {[relativeDay(calendarDaysUntil(lead.iso), t), startTime(lead.iso), lead.location].filter(Boolean).join('  ·  ')}
                </Text>
              ) : null}
              {lead?.note ? <Text style={styles.headlineNote} numberOfLines={3}>{lead.note}</Text> : null}
            </Animated.View>

            {then.length > 0 ? (
              <View style={styles.then}>
                {then.map(m => (
                  <Animated.View key={m.id} layout={LinearTransition.duration(320)} entering={FadeIn.duration(200)}
                    exiting={FadeOut.duration(160)} style={styles.thenRow}>
                    <Text style={styles.thenTime}>{startTime(m.match_date) ?? '–'}</Text>
                    <Crest url={m.opponent_logo_url} name={m.opponent} size={20} />
                    <View style={styles.thenBody}>
                      <Text style={styles.thenName} numberOfLines={1}>
                        {m.is_home === false ? t('schedule.awayVs', { opponent: m.opponent }) : m.opponent}
                      </Text>
                      {m.notes?.trim() ? (
                        <Text style={styles.thenNote} numberOfLines={1}>{m.notes.replace(/\s+/g, ' ').trim()}</Text>
                      ) : null}
                    </View>
                    {places && m.location ? (
                      <Text style={styles.thenPlace} numberOfLines={1}>{m.location}</Text>
                    ) : null}
                  </Animated.View>
                ))}
              </View>
            ) : null}
          </View>

          {/* The dark room between the light and the boxes. */}
          <View style={styles.spacer} />

          {openPolls.length > 0 ? (
            <Animated.View entering={FadeIn.duration(200)} exiting={FadeOut.duration(160)} style={styles.polls}>
              <Text style={styles.sectionTitle}>{t('polls.title')}</Text>
              <View style={styles.pollList}>
                {openPolls.slice(0, POLLS_SHOWN).map(p => (
                  <Animated.View key={p.id} layout={LinearTransition.duration(260)} entering={FadeIn.duration(200)} exiting={FadeOut.duration(160)}>
                    <PollRow
                      poll={p}
                      t={t}
                      onPress={() => (p.myVote ? navigation.navigate('Polls') : navigation.navigate('Vote', { pollId: p.id }))}
                    />
                  </Animated.View>
                ))}
              </View>
              {openPolls.length > POLLS_SHOWN ? (
                <PressableScale style={styles.pollMore} scaleTo={0.96} onPress={() => navigation.navigate('Polls')}>
                  <Text style={styles.boxLine}>{t('home.more', { count: openPolls.length - POLLS_SHOWN })}</Text>
                </PressableScale>
              ) : null}
            </Animated.View>
          ) : null}

          <Text style={styles.sectionTitle}>{t('home.sectionToday')}</Text>

          <View style={styles.bento}>
            <Box
              style={styles.boxTall}
              label={t('home.events')}
              figure={String(todayCount)}
              size={58}
            >
              {/* The count alone left the tall box mostly air; what the events
                  actually are is the useful thing to put in it. */}
              {todayList.length === 0 ? <Text style={styles.boxLine}>{t('home.nothingOn')}</Text> : null}
              {todayList.slice(0, 2).map(e => (
                <Text key={e.id} style={styles.boxLine} numberOfLines={1}>
                  {[e.time, e.title].filter(Boolean).join('  ')}
                </Text>
              ))}
              {todayList.length > 2 ? (
                <Text style={styles.boxLine}>{t('home.more', { count: todayList.length - 2 })}</Text>
              ) : null}
            </Box>
            <View style={styles.bentoCol}>
              <Box
                style={styles.boxMid}
                label={t('home.polls')}
                figure={String(pollCount)}
                sub={pollCount === 0 ? t('home.pollsNone') : t('home.pollsWaiting')}
                size={40}
                // Always opens: with nothing to vote on, it is where you start one.
                onPress={() => navigation.navigate('Polls')}
              />
              <Box
                style={styles.boxShort}
                label={t('home.fines')}
                // Kr first. Owing only cakes should not read as owing nothing.
                figure={!fineBox.loaded ? '—' : String(owedThing?.count ?? fineBox.owed)}
                unit={!fineBox.loaded ? undefined : owedThing?.unit ?? t('common.kr')}
                size={30}
                onPress={onOpenFines}
              />
            </View>
          </View>
        </ScrollView>
      </Reveal>
    </View>
  );
}

// ── The match ──────────────────────────────────────────────────────────────

/**
 * The match, as one line in the light: crest, who, and when. It was a card with
 * both crests and the kick-off between them, which made the week's fixture
 * louder than the session you actually have to turn up to.
 */
function MatchLine({ match, t }: {
  match: NextMatch | null;
  t: TFunction;
}) {
  if (!match) {
    return <Text style={styles.matchLine}>{t('home.noMatch')}</Text>;
  }
  const days = calendarDaysUntil(match.match_date);
  const when = days === 0 ? t('home.matchToday')
    : days === 1 ? t('home.matchTomorrow')
    : t('home.matchInDays', { count: days });
  const venue = match.is_home === false ? ` ${t('home.awayShort')}`
    : match.is_home ? ` ${t('home.homeShort')}` : '';
  return (
    <View style={styles.matchRow}>
      <Crest url={match.opponent_logo_url} name={match.opponent} size={20} />
      <Text style={styles.matchLine} numberOfLines={1}>
        {match.opponent}{venue}  ·  {when} {localTime(match.match_date)}
      </Text>
    </View>
  );
}

// ── Polls ──────────────────────────────────────────────────────────────────

/** One open poll: tap to vote, or, once you have, to see how it stands. */
function PollRow({ poll, t, onPress }: { poll: Poll; t: TFunction; onPress: () => void }) {
  return (
    <PressableScale style={styles.poll} scaleTo={0.98} dim={false} onPress={onPress}>
      <View style={styles.pollBody}>
        <Text style={styles.pollQuestion} numberOfLines={2}>{poll.question}</Text>
        <Text style={styles.boxSub} numberOfLines={1}>
          {endsIn(poll.closesAt, t)}  ·  {t('polls.turnout', { count: poll.voters, total: poll.squad })}
        </Text>
      </View>
      {poll.myVote ? (
        <Ionicons name="checkmark-circle" size={22} color={TEXT.secondary} />
      ) : (
        <View style={styles.pollVote}><Text style={styles.pollVoteText}>{t('polls.vote')}</Text></View>
      )}
    </PressableScale>
  );
}

// ── Boxes ──────────────────────────────────────────────────────────────────

/**
 * One box: a small tracked label, a thin figure, a word under it. Schedule's day
 * card, in the sizes the grid gives it.
 */
function Box({ label, figure, unit, sub, size, style, onPress, children }: {
  label: string; figure: string; unit?: string; sub?: string; size: number;
  style?: object; onPress?: () => void; children?: React.ReactNode;
}) {
  const content = (
    <>
      <View style={styles.boxHead}>
        <Text style={styles.boxLabel} numberOfLines={1}>{label}</Text>
        {children}
      </View>
      <View>
        <View style={styles.figureRow}>
          <Text
            allowFontScaling={false}
            numberOfLines={1}
            style={[styles.boxFigure, { fontSize: size, lineHeight: Math.round(size * 1.06) }]}
          >
            {figure}
          </Text>
          {unit ? <Text allowFontScaling={false} style={styles.boxUnit}>{unit}</Text> : null}
        </View>
        {sub ? <Text style={styles.boxSub} numberOfLines={1}>{sub}</Text> : null}
      </View>
    </>
  );
  return onPress ? (
    <PressableScale style={[styles.box, style]} scaleTo={0.96} dim={false} haptic="medium" onPress={onPress}>
      {content}
    </PressableScale>
  ) : (
    <View style={[styles.box, style]}>{content}</View>
  );
}

// ── Dates ──────────────────────────────────────────────────────────────────

/**
 * Whole calendar days between today and the day of `iso`, in local time.
 * Not `ceil(ms / 86400000)`: seen at 11:00 on Sunday, a Monday 20:00 kick-off is
 * 33 hours away and would round up to "in 2 days" when it is tomorrow.
 */
function calendarDaysUntil(iso: string): number {
  const d = new Date(iso);
  const day = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  return Math.max(0, Math.round((day - today) / 86400000));
}

function relativeDay(days: number, t: TFunction): string {
  if (days <= 0) return t('common.today');
  if (days === 1) return t('common.tomorrow');
  return t('common.inDays', { count: days });
}

/** Stored at local midnight: an all-day event, not a 00:00 start. */
function allDay(iso: string): boolean {
  const d = new Date(iso);
  return d.getHours() === 0 && d.getMinutes() === 0;
}

/** An all-day event has no time: "00:00" is not when anybody turns up. */
function startTime(iso: string): string | null {
  return allDay(iso) ? null : localTime(iso);
}

/** Says it is a match: on Home there is no match card around the name to do that. */
function matchTitle(m: NextMatch, t: TFunction): string {
  return t(m.is_home === false ? 'home.matchVsAway' : 'home.matchVs', { opponent: m.opponent });
}

// ── Styles ─────────────────────────────────────────────────────────────────

const styles = StyleSheet.create({
  root: { flex: 1 },
  scroll: { flexGrow: 1 },
  spacer: { flexGrow: 1, minHeight: DARK_ROOM },

  lead: { paddingHorizontal: TEXT_INSET, paddingTop: 14 },
  matchRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  matchLine: { fontFamily: UI_FONT_REGULAR, fontSize: 15, color: TEXT.primary, flexShrink: 1 },
  headline: {
    fontFamily: LIGHT_FONT, fontSize: 36, lineHeight: 42,
    color: TEXT.primary, letterSpacing: -1, marginTop: 14,
  },
  headlineMeta: {
    fontFamily: UI_FONT_REGULAR, fontSize: 16,
    color: TEXT.secondary, marginTop: 6,
  },

  headlineNote: {
    fontFamily: UI_FONT_REGULAR, fontSize: 15, lineHeight: 21,
    color: TEXT.primary, marginTop: 8,
  },
  then: { marginTop: 18, gap: 10 },
  thenRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  thenTime: {
    minWidth: 44, fontFamily: UI_FONT_REGULAR, fontSize: 15, color: TEXT.secondary, fontVariant: ['tabular-nums'],
  },
  thenBody: { flex: 1, gap: 2 },
  thenNote: { fontFamily: UI_FONT_REGULAR, fontSize: 13, color: TEXT.secondary },
  thenName: { fontFamily: UI_FONT_REGULAR, fontSize: 15, color: TEXT.primary },
  thenPlace: { maxWidth: '40%', fontFamily: UI_FONT_REGULAR, fontSize: 14, color: TEXT.secondary },

  // Schedule's and the fine box's section headline, to the point.
  sectionTitle: {
    fontFamily: DISPLAY_FONT, fontSize: 24, color: TEXT.primary, letterSpacing: -0.6,
    marginHorizontal: TEXT_INSET, marginBottom: 12,
  },

  polls: { marginBottom: 24 },
  pollList: { gap: GAP, marginHorizontal: PAD },
  poll: {
    flexDirection: 'row', alignItems: 'center', gap: 14,
    borderRadius: RADIUS.lg, backgroundColor: SURFACE.raised,
    paddingHorizontal: BOX_PAD_X, paddingVertical: 14,
  },
  pollBody: { flex: 1 },
  pollQuestion: { fontFamily: UI_FONT_REGULAR, fontSize: 16, lineHeight: 21, color: TEXT.primary },
  pollVote: {
    borderRadius: RADIUS.pill, backgroundColor: TEXT.primary, paddingHorizontal: 18, paddingVertical: 9,
  },
  pollVoteText: { fontFamily: UI_FONT, fontSize: 14, color: SURFACE.base },
  pollMore: { alignSelf: 'flex-start', marginHorizontal: TEXT_INSET, paddingTop: 12, paddingBottom: 4 },

  bento: { flexDirection: 'row', gap: GAP, marginHorizontal: PAD, height: BENTO_H },
  bentoCol: { flex: 1, gap: GAP },
  box: {
    borderRadius: RADIUS.lg,
    backgroundColor: SURFACE.raised,
    paddingHorizontal: BOX_PAD_X, paddingTop: 16, paddingBottom: 14,
    justifyContent: 'space-between',
  },
  // Different sizes on purpose: a tall one beside a taller and a shorter.
  boxTall: { flex: 1.15 },
  boxMid: { flex: 1.3 },
  boxShort: { flex: 1 },

  boxHead: { gap: 10 },
  boxLabel: { fontFamily: UI_FONT, fontSize: 12, letterSpacing: 1.4, color: TEXT.tertiary },
  boxLine: { fontFamily: UI_FONT_REGULAR, fontSize: 14, color: TEXT.secondary },
  figureRow: { flexDirection: 'row', alignItems: 'baseline', gap: 3 },
  boxFigure: { fontFamily: THIN_FONT, color: TEXT.primary, letterSpacing: -2 },
  boxUnit: { fontFamily: LIGHT_FONT, fontSize: 16, color: TEXT.primary },
  boxSub: { fontFamily: UI_FONT_REGULAR, fontSize: 13, color: TEXT.secondary, marginTop: 2 },
});
