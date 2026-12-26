/**
 * VoteScreen — cast (or change) your vote in one poll.
 *
 * Every name or answer gets its own full-width row, so a squad of 25 is a
 * list you scroll and read, not a cloud of chips. Teammates are sorted by
 * first name. One tap votes: the row fills, a tick appears, and the sheet
 * closes itself a moment later.
 *
 * Your own name is in the list but can't be picked — the server refuses a
 * vote for yourself, and leaving it out would look like a mistake.
 *
 * A page sheet (`presentation: 'modal'`), since it scrolls — so it has a close
 * button. See GiveFineScreen.
 */
import React, { useMemo, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, Alert } from 'react-native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';
import { Ionicons } from '@expo/vector-icons';
import PressableScale from '../../components/ui/PressableScale';
import haptics from '../../utils/haptics';
import { useAuth } from '../../context/AuthContext';
import { usePolls } from '../../components/athlete/usePolls';
import { SURFACE, TEXT, RADIUS } from '../../utils/tokens';
import { DISPLAY_FONT, UI_FONT, UI_FONT_REGULAR } from '../../utils/type';
import type { AthleteStackParamList } from '../../navigation/RootNavigator';

type Props = NativeStackScreenProps<AthleteStackParamList, 'Vote'>;

/** Long enough to see your choice land before the sheet goes. */
const CLOSE_AFTER_MS = 350;

export default function VoteScreen({ navigation, route }: Props) {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const { profile } = useAuth();
  const { polls, vote } = usePolls();
  const poll = polls.find(p => p.id === route.params.pollId);
  const [picked, setPicked] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const options = useMemo(() => {
    if (!poll) return [];
    return poll.kind === 'players'
      ? [...poll.options].sort((a, b) => a.label.localeCompare(b.label, 'nb'))
      : poll.options;
  }, [poll]);

  if (!poll) {
    return (
      <View style={styles.root}>
        <Header title="" onClose={() => navigation.goBack()} />
      </View>
    );
  }

  const current = picked ?? poll.myVote;

  const choose = async (optionId: string) => {
    if (busy) return;
    if (optionId === poll.myVote) { navigation.goBack(); return; }
    setBusy(true);
    setPicked(optionId);
    haptics.selection();
    const err = await vote(poll.id, optionId);
    if (err) {
      setBusy(false);
      setPicked(null);
      haptics.error();
      Alert.alert(t('polls.failed'), err);
      return;
    }
    haptics.success();
    setTimeout(() => navigation.goBack(), CLOSE_AFTER_MS);
  };

  return (
    <View style={styles.root}>
      <Header title={poll.question} onClose={() => navigation.goBack()} />
      <Text style={styles.hint}>{t(poll.anonymous ? 'polls.anonHint' : 'polls.openHint')}</Text>

      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={[styles.list, { paddingBottom: insets.bottom + 24 }]}
      >
        {options.map(o => {
          const self = o.playerId != null && o.playerId === profile?.id;
          const on = o.id === current;
          return (
            <PressableScale
              key={o.id}
              style={[styles.row, on && styles.rowOn, self && styles.rowSelf]}
              scaleTo={0.98}
              haptic="none"
              disabled={self}
              onPress={() => choose(o.id)}
            >
              <Text style={[styles.rowText, on && styles.rowTextOn, self && styles.rowTextSelf]} numberOfLines={2}>
                {o.label}
              </Text>
              {self ? <Text style={styles.selfTag}>{t('polls.you')}</Text> : null}
              {on ? <Ionicons name="checkmark" size={20} color={SURFACE.base} /> : null}
            </PressableScale>
          );
        })}
      </ScrollView>
    </View>
  );
}

function Header({ title, onClose }: { title: string; onClose: () => void }) {
  return (
    <View style={styles.header}>
      <Text style={styles.title}>{title}</Text>
      <PressableScale style={styles.close} scaleTo={0.9} onPress={onClose}>
        <Ionicons name="close" size={18} color={TEXT.secondary} />
      </PressableScale>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: SURFACE.base },
  header: {
    flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12,
    paddingLeft: 24, paddingRight: 16, paddingTop: 22, paddingBottom: 6,
  },
  title: { flex: 1, fontFamily: DISPLAY_FONT, fontSize: 24, lineHeight: 30, color: TEXT.primary, letterSpacing: -0.6 },
  close: {
    width: 32, height: 32, borderRadius: RADIUS.pill, backgroundColor: SURFACE.raised,
    alignItems: 'center', justifyContent: 'center',
  },
  hint: { fontFamily: UI_FONT_REGULAR, fontSize: 13, color: TEXT.tertiary, paddingHorizontal: 24, paddingBottom: 14 },

  list: { paddingHorizontal: 8, gap: 6 },
  row: {
    minHeight: 56, borderRadius: RADIUS.md, backgroundColor: SURFACE.raised,
    paddingHorizontal: 18, paddingVertical: 14, flexDirection: 'row', alignItems: 'center', gap: 10,
  },
  rowOn: { backgroundColor: TEXT.primary },
  // Colours, not opacity: PressableScale animates opacity itself.
  rowSelf: { backgroundColor: SURFACE.recessed },
  rowText: { flex: 1, fontFamily: UI_FONT, fontSize: 16, color: TEXT.primary },
  rowTextOn: { color: SURFACE.base },
  rowTextSelf: { color: TEXT.faint },
  selfTag: { fontFamily: UI_FONT_REGULAR, fontSize: 13, color: TEXT.faint },
});
