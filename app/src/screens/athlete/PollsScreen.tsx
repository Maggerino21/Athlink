/**
 * PollsScreen — every poll from the last 30 days, who made it, and how the
 * votes stand right now, open or ended.
 *
 * "Vote" opens VoteScreen — every name or answer in a vertical list. A poll made
 * open says who voted for what under each answer; an anonymous one never does.
 * Votes arrive while you watch: the bars grow and the answers change places.
 *
 * A page sheet (`presentation: 'modal'`) — it scrolls, so it has a close
 * button. See GiveFineScreen.
 */
import React, { useEffect, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, Alert, RefreshControl } from 'react-native';
import Animated, { Easing, FadeIn, LinearTransition, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { Ionicons } from '@expo/vector-icons';
import PressableScale from '../../components/ui/PressableScale';
import Reveal from '../../components/ui/Reveal';
import haptics from '../../utils/haptics';
import { supabase } from '../../lib/supabase';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useAuth } from '../../context/AuthContext';
import { getInitials } from '../../utils/initials';
import { usePolls, notifyPollsChanged, type Poll, type PollOption } from '../../components/athlete/usePolls';
import { SURFACE, TEXT, RADIUS } from '../../utils/tokens';
import { DISPLAY_FONT, UI_FONT, UI_FONT_REGULAR } from '../../utils/type';
import type { AthleteStackParamList } from '../../navigation/RootNavigator';

type Props = NativeStackScreenProps<AthleteStackParamList, 'Polls'>;

export default function PollsScreen({ navigation }: Props) {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const { loaded, polls, reload } = usePolls();
  const [refreshing, setRefreshing] = useState(false);

  const onRefresh = async () => {
    setRefreshing(true);
    await reload();
    setRefreshing(false);
  };

  return (
    <View style={styles.root}>
      <View style={styles.header}>
        <Text style={styles.title}>{t('polls.title')}</Text>
        <PressableScale style={styles.close} scaleTo={0.9} onPress={() => navigation.goBack()}>
          <Ionicons name="close" size={18} color={TEXT.secondary} />
        </PressableScale>
      </View>

      <Reveal ready={loaded}>
        <ScrollView
          showsVerticalScrollIndicator={false}
          contentContainerStyle={styles.list}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={TEXT.tertiary} />}
        >
          {polls.length === 0 ? (
            <Text style={styles.empty}>{t('polls.empty')}</Text>
          ) : (
            polls.map(p => (
              <Animated.View key={p.id} layout={LinearTransition} entering={FadeIn}>
                <PollCard poll={p} t={t} />
              </Animated.View>
            ))
          )}
        </ScrollView>
      </Reveal>

      <View style={[styles.footer, { paddingBottom: insets.bottom + 8 }]}>
        <PressableScale style={styles.primary} scaleTo={0.97} onPress={() => navigation.navigate('NewPoll')}>
          <Text style={styles.primaryText}>{t('polls.new')}</Text>
        </PressableScale>
      </View>
    </View>
  );
}

export function PollCard({ poll, t }: { poll: Poll; t: TFunction }) {
  const navigation = useNavigation<NativeStackNavigationProp<AthleteStackParamList>>();
  const openVote = () => navigation.navigate('Vote', { pollId: poll.id });

  const endNow = () => {
    Alert.alert(t('polls.endTitle'), t('polls.endBody'), [
      { text: t('common.cancel'), style: 'cancel' },
      {
        text: t('polls.endNow'),
        onPress: async () => {
          await supabase.rpc('end_poll', { p_poll_id: poll.id });
          haptics.success();
          notifyPollsChanged();
        },
      },
    ]);
  };

  const remove = () => {
    Alert.alert(t('polls.removeTitle'), t('polls.removeBody'), [
      { text: t('common.cancel'), style: 'cancel' },
      {
        text: t('polls.remove'),
        style: 'destructive',
        onPress: async () => {
          const { error } = await supabase.rpc('remove_poll', { p_poll_id: poll.id });
          if (error) { Alert.alert(t('polls.failed'), error.message); return; }
          haptics.soft();
          notifyPollsChanged();
        },
      },
    ]);
  };

  const report = () => {
    Alert.alert(t('polls.reportTitle'), t('polls.reportBody'), [
      { text: t('common.cancel'), style: 'cancel' },
      {
        text: t('chat.report'),
        style: 'destructive',
        onPress: async () => {
          const { error } = await supabase.rpc('report_content', { p_kind: 'poll', p_id: poll.id });
          if (error) { Alert.alert(t('polls.failed'), error.message); return; }
          haptics.soft();
          notifyPollsChanged();
        },
      },
    ]);
  };

  const meta = poll.open
    ? `${endsIn(poll.closesAt, t)}  ·  ${t('polls.turnout', { count: poll.voters, total: poll.squad })}`
    : `${t('polls.ended')}  ·  ${t('polls.votes', { count: poll.voters })}`;

  return (
    <View style={styles.card}>
      <View style={styles.maker}>
        <View style={styles.disc}>
          <Text allowFontScaling={false} style={styles.initials}>{getInitials(poll.creator ?? '') || '?'}</Text>
        </View>
        <Text style={styles.makerText} numberOfLines={1}>
          {poll.mine ? t('polls.byYou') : t('polls.by', { name: poll.creator ?? '—' })}
        </Text>
      </View>
      <Text style={styles.question}>{poll.question}</Text>
      <Text style={styles.meta}>{meta}</Text>

      <Results poll={poll} t={t} />
      {poll.open && !poll.myVote ? (
        <PressableScale style={styles.voteBtn} scaleTo={0.97} haptic="soft" onPress={openVote}>
          <Text style={styles.voteBtnText}>{t('polls.vote')}</Text>
        </PressableScale>
      ) : null}
      {poll.open ? <Text style={styles.hint}>{t(poll.anonymous ? 'polls.anonHint' : 'polls.openHint')}</Text> : null}

      <View style={styles.actions}>
        {poll.open && poll.myVote ? (
          <PressableScale style={styles.action} scaleTo={0.95} onPress={openVote}>
            <Text style={styles.actionText}>{t('polls.changeVote')}</Text>
          </PressableScale>
        ) : null}
        {poll.open && poll.mine ? (
          <PressableScale style={styles.action} scaleTo={0.95} onPress={endNow}>
            <Text style={styles.actionText}>{t('polls.endNow')}</Text>
          </PressableScale>
        ) : null}
        {poll.canRemove ? (
          <PressableScale style={styles.action} scaleTo={0.95} onPress={remove}>
            <Text style={styles.actionText}>{t('polls.remove')}</Text>
          </PressableScale>
        ) : null}
        {!poll.mine ? (
          <PressableScale style={styles.action} scaleTo={0.95} onPress={report}>
            <Text style={styles.actionText}>{t('chat.report')}</Text>
          </PressableScale>
        ) : null}
      </View>
    </View>
  );
}

/**
 * How the votes stand: most first, the leader(s) in bold, with a trophy once it
 * is over. A players poll shows only those who got a vote — 20 rows of zeros say
 * nothing.
 */
function Results({ poll, t }: { poll: Poll; t: TFunction }) {
  const { profile } = useAuth();
  const max = Math.max(0, ...poll.options.map(o => o.votes));
  const rows = [...poll.options]
    .filter(o => poll.kind === 'text' || o.votes > 0)
    .sort((a, b) => b.votes - a.votes);
  if (rows.length === 0) return <Text style={styles.hint}>{t(poll.open ? 'polls.noVotesYet' : 'polls.noVotes')}</Text>;

  // First names, unless two voters share one.
  const everyone = poll.options.flatMap(o => o.who ?? []);
  const first = (name: string) => name.split(' ')[0];
  const nameOf = (w: { id: string; name: string }) => (
    w.id === profile?.id ? t('chat.you')
      : everyone.some(x => x.id !== w.id && first(x.name) === first(w.name)) ? w.name : first(w.name));
  const namesOf = (o: PollOption) => [...(o.who ?? [])]
    .sort((a, b) => Number(b.id === profile?.id) - Number(a.id === profile?.id)).map(nameOf).join(', ');

  return (
    <View style={styles.rows}>
      {rows.map(o => {
        const top = max > 0 && o.votes === max;
        const names = namesOf(o);
        return (
          <Animated.View key={o.id} layout={LinearTransition.duration(260)} entering={FadeIn.duration(200)} style={styles.result}>
            <Bar share={max ? o.votes / max : 0} />
            <View style={styles.resultLine}>
              {top && !poll.open ? <Ionicons name="trophy" size={15} color={TEXT.primary} /> : null}
              <Text style={[styles.resultText, top && styles.resultTop]} numberOfLines={1}>{o.label}</Text>
              {o.id === poll.myVote ? <Text style={styles.yours}>{t('polls.yourVote')}</Text> : null}
              <Text style={[styles.resultCount, top && styles.resultTop]}>{o.votes}</Text>
            </View>
            {names ? <Text style={styles.names}>{names}</Text> : null}
          </Animated.View>
        );
      })}
    </View>
  );
}

function Bar({ share }: { share: number }) {
  const x = useSharedValue(share);
  useEffect(() => { x.value = withTiming(share, { duration: 320, easing: Easing.out(Easing.cubic) }); }, [share, x]);
  const style = useAnimatedStyle(() => ({ transform: [{ scaleX: x.value }] }));
  return <Animated.View style={[styles.bar, style]} />;
}

function endsIn(iso: string, t: TFunction): string {
  const mins = Math.max(1, Math.round((new Date(iso).getTime() - Date.now()) / 60000));
  if (mins < 60) return t('polls.endsMinutes', { count: mins });
  const hours = Math.round(mins / 60);
  if (hours < 24) return t('polls.endsHours', { count: hours });
  return t('polls.endsDays', { count: Math.round(hours / 24) });
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: SURFACE.base },
  header: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingLeft: 24, paddingRight: 16, paddingTop: 22, paddingBottom: 14,
  },
  title: { fontFamily: DISPLAY_FONT, fontSize: 24, color: TEXT.primary, letterSpacing: -0.6 },
  close: {
    width: 32, height: 32, borderRadius: RADIUS.pill, backgroundColor: SURFACE.raised,
    alignItems: 'center', justifyContent: 'center',
  },

  list: { paddingHorizontal: 8, paddingBottom: 24, gap: 8 },
  empty: { fontFamily: UI_FONT_REGULAR, fontSize: 16, color: TEXT.secondary, textAlign: 'center', marginTop: 40, paddingHorizontal: 32 },

  card: { backgroundColor: SURFACE.raised, borderRadius: RADIUS.lg, padding: 18, gap: 12 },
  question: { fontFamily: DISPLAY_FONT, fontSize: 20, color: TEXT.primary, letterSpacing: -0.4 },
  meta: { fontFamily: UI_FONT_REGULAR, fontSize: 13, color: TEXT.tertiary, marginTop: -6 },
  hint: { fontFamily: UI_FONT_REGULAR, fontSize: 13, color: TEXT.tertiary },

  rows: { gap: 6 },
  voteBtn: { height: 50, borderRadius: RADIUS.pill, backgroundColor: TEXT.primary, alignItems: 'center', justifyContent: 'center' },
  voteBtnText: { fontFamily: UI_FONT, fontSize: 16, color: SURFACE.base },
  maker: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  disc: {
    width: 24, height: 24, borderRadius: RADIUS.pill, backgroundColor: SURFACE.active,
    alignItems: 'center', justifyContent: 'center',
  },
  initials: { fontFamily: UI_FONT, fontSize: 9, color: TEXT.secondary },
  makerText: { flex: 1, fontFamily: UI_FONT, fontSize: 13, color: TEXT.secondary },

  result: {
    minHeight: 44, borderRadius: RADIUS.md, backgroundColor: SURFACE.recessed, overflow: 'hidden',
    paddingHorizontal: 14, paddingVertical: 11, justifyContent: 'center', gap: 3,
  },
  resultLine: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  names: { fontFamily: UI_FONT_REGULAR, fontSize: 13, lineHeight: 18, color: TEXT.secondary },
  // Full width, scaled from the left edge: a percentage width fell short.
  bar: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, transformOrigin: 'left', backgroundColor: SURFACE.active },
  resultText: { flex: 1, fontFamily: UI_FONT_REGULAR, fontSize: 15, color: TEXT.secondary },
  resultTop: { fontFamily: UI_FONT, color: TEXT.primary },
  resultCount: { fontFamily: UI_FONT_REGULAR, fontSize: 15, color: TEXT.secondary },
  yours: { fontFamily: UI_FONT_REGULAR, fontSize: 12, color: TEXT.tertiary },

  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  action: {
    height: 34, paddingHorizontal: 14, borderRadius: RADIUS.pill, backgroundColor: SURFACE.active,
    alignItems: 'center', justifyContent: 'center',
  },
  actionText: { fontFamily: UI_FONT, fontSize: 13, color: TEXT.secondary },

  footer: { paddingHorizontal: 8, paddingTop: 10, backgroundColor: SURFACE.base },
  primary: { height: 54, borderRadius: RADIUS.pill, backgroundColor: TEXT.primary, alignItems: 'center', justifyContent: 'center' },
  primaryText: { fontFamily: UI_FONT, fontSize: 16, color: SURFACE.base },
});
