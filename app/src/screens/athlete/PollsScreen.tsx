/**
 * PollsScreen — every poll from the last 30 days: vote in the open ones, see
 * who won the closed ones.
 *
 * An open poll shows one button: "Vote", or once you have, your choice with
 * "Change". It opens VoteScreen — every name or answer in a vertical list.
 * Results stay hidden until the poll closes (only "7 of 24 voted" shows), so
 * nobody votes with the crowd.
 *
 * A page sheet (`presentation: 'modal'`) — it scrolls, so it has a close
 * button. See GiveFineScreen.
 */
import React, { useState } from 'react';
import { View, Text, StyleSheet, ScrollView, Alert, RefreshControl } from 'react-native';
import Animated, { FadeIn, LinearTransition } from 'react-native-reanimated';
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
import { usePolls, notifyPollsChanged, type Poll } from '../../components/athlete/usePolls';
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
  const myChoice = poll.options.find(o => o.id === poll.myVote)?.label;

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
      <Text style={styles.question}>{poll.question}</Text>
      <Text style={styles.meta}>{meta}</Text>

      {poll.open ? (
        myChoice ? (
          <PressableScale style={styles.voted} scaleTo={0.98} onPress={openVote}>
            <Ionicons name="checkmark-circle" size={20} color={TEXT.primary} />
            <Text style={styles.votedText} numberOfLines={1}>{myChoice}</Text>
            <Text style={styles.change}>{t('polls.changeVote')}</Text>
          </PressableScale>
        ) : (
          <PressableScale style={styles.voteBtn} scaleTo={0.97} haptic="soft" onPress={openVote}>
            <Text style={styles.voteBtnText}>{t('polls.vote')}</Text>
          </PressableScale>
        )
      ) : (
        <Results poll={poll} t={t} />
      )}

      {poll.open && !poll.myVote ? <Text style={styles.hint}>{t('polls.secret')}</Text> : null}

      <View style={styles.actions}>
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
 * A closed poll: answers by votes, the leader(s) marked. A players poll shows
 * only those who got a vote — 20 rows of zeros say nothing.
 */
function Results({ poll, t }: { poll: Poll; t: TFunction }) {
  const max = Math.max(0, ...poll.options.map(o => o.votes ?? 0));
  const rows = [...poll.options]
    .filter(o => poll.kind === 'text' || (o.votes ?? 0) > 0)
    .sort((a, b) => (b.votes ?? 0) - (a.votes ?? 0));
  if (rows.length === 0) return <Text style={styles.hint}>{t('polls.noVotes')}</Text>;
  return (
    <View style={styles.rows}>
      {rows.map(o => {
        const n = o.votes ?? 0;
        const top = max > 0 && n === max;
        return (
          <View key={o.id} style={styles.result}>
            <View style={[styles.bar, { transform: [{ scaleX: max ? n / max : 0 }] }, top && styles.barTop]} />
            {top ? <Ionicons name="trophy" size={15} color={TEXT.primary} /> : null}
            <Text style={[styles.resultText, top && styles.resultTop]} numberOfLines={1}>{o.label}</Text>
            {o.id === poll.myVote ? <Text style={styles.yours}>{t('polls.yourVote')}</Text> : null}
            <Text style={[styles.resultCount, top && styles.resultTop]}>{n}</Text>
          </View>
        );
      })}
    </View>
  );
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
  voted: {
    minHeight: 50, borderRadius: RADIUS.md, backgroundColor: SURFACE.active,
    paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center', gap: 10,
  },
  votedText: { flex: 1, fontFamily: UI_FONT, fontSize: 15, color: TEXT.primary },
  change: { fontFamily: UI_FONT, fontSize: 14, color: TEXT.secondary },

  result: {
    height: 44, borderRadius: RADIUS.md, backgroundColor: SURFACE.recessed, overflow: 'hidden',
    paddingHorizontal: 14, flexDirection: 'row', alignItems: 'center', gap: 8,
  },
  // Full width, scaled from the left edge: a percentage width fell short.
  bar: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, transformOrigin: 'left', backgroundColor: SURFACE.raised },
  barTop: { backgroundColor: SURFACE.active },
  resultText: { flex: 1, fontFamily: UI_FONT_REGULAR, fontSize: 15, color: TEXT.secondary },
  resultTop: { fontFamily: UI_FONT, color: TEXT.primary },
  resultCount: { fontFamily: UI_FONT_REGULAR, fontSize: 15, color: TEXT.secondary },
  yours: { fontFamily: UI_FONT_REGULAR, fontSize: 12, color: TEXT.tertiary },

  actions: { flexDirection: 'row', gap: 8 },
  action: {
    height: 34, paddingHorizontal: 14, borderRadius: RADIUS.pill, backgroundColor: SURFACE.active,
    alignItems: 'center', justifyContent: 'center',
  },
  actionText: { fontFamily: UI_FONT, fontSize: 13, color: TEXT.secondary },

  footer: { paddingHorizontal: 8, paddingTop: 10, backgroundColor: SURFACE.base },
  primary: { height: 54, borderRadius: RADIUS.pill, backgroundColor: TEXT.primary, alignItems: 'center', justifyContent: 'center' },
  primaryText: { fontFamily: UI_FONT, fontSize: 16, color: SURFACE.base },
});
