/**
 * NewPollScreen — ask the squad something.
 *
 * Four inputs at most: the question, who or what to vote for, whether the votes
 * have names on them, and when it ends. "Teammates" (the default — Man of the Match, awards, "who has to…")
 * needs no answers typed: the whole squad is the list. "Own answers" takes 2–6.
 *
 * Anyone in the squad can make a poll. The creator can end it early; the
 * creator, the botsjef or a club manager can remove it (see remove_poll).
 */
import React, { useState } from 'react';
import { View, Text, StyleSheet, ScrollView, TextInput, KeyboardAvoidingView, Alert, ActivityIndicator } from 'react-native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';
import { Ionicons } from '@expo/vector-icons';
import DateTimePicker from '@react-native-community/datetimepicker';
import { localeTag } from '../../utils/format';
import PressableScale from '../../components/ui/PressableScale';
import haptics from '../../utils/haptics';
import { supabase } from '../../lib/supabase';
import { notifyPollsChanged } from '../../components/athlete/usePolls';
import { SURFACE, TEXT, RADIUS } from '../../utils/tokens';
import { DISPLAY_FONT, UI_FONT, UI_FONT_REGULAR } from '../../utils/type';
import type { AthleteStackParamList } from '../../navigation/RootNavigator';

type Props = NativeStackScreenProps<AthleteStackParamList, 'NewPoll'>;

const MAX_ANSWERS = 6;
/** The server takes an end from a minute ahead up to 30 days out. */
const MIN_AHEAD_MS = 15 * 60_000;
const MAX_AHEAD_MS = 30 * 24 * 3600_000;

/** Tomorrow at this time, on the next quarter hour: a sensible default for most votes. */
function defaultEnd(): Date {
  const d = new Date(Date.now() + 24 * 3600_000);
  d.setSeconds(0, 0);
  d.setMinutes(Math.ceil(d.getMinutes() / 15) * 15);
  return d;
}

export default function NewPollScreen({ navigation }: Props) {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const [question, setQuestion] = useState('');
  const [kind, setKind] = useState<'players' | 'text'>('players');
  const [answers, setAnswers] = useState(['', '']);
  const [anonymous, setAnonymous] = useState(true);
  const [ends, setEnds] = useState<Date>(defaultEnd);
  const [saving, setSaving] = useState(false);

  const filled = answers.filter(a => a.trim()).length;
  const ready = question.trim().length > 0 && (kind === 'players' || filled >= 2);

  const create = async () => {
    if (!ready || saving) return;
    if (ends.getTime() < Date.now() + 60_000) {
      haptics.error();
      Alert.alert(t('polls.endPassedTitle'), t('polls.endPassedBody'));
      return;
    }
    setSaving(true);
    const { error } = await supabase.rpc('create_poll', {
      p_question: question.trim(),
      p_kind: kind,
      p_options: kind === 'text' ? answers : null,
      p_closes_at: ends.toISOString(),
      p_anonymous: anonymous,
    });
    setSaving(false);
    if (error) {
      haptics.error();
      Alert.alert(t('polls.failed'), error.message);
      return;
    }
    haptics.success();
    notifyPollsChanged();
    navigation.goBack();
  };

  return (
    <KeyboardAvoidingView style={styles.root} behavior="padding">
      <View style={styles.header}>
        <Text style={styles.title}>{t('polls.new')}</Text>
        <PressableScale style={styles.close} scaleTo={0.9} onPress={() => navigation.goBack()}>
          <Ionicons name="close" size={18} color={TEXT.secondary} />
        </PressableScale>
      </View>

      <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
        <TextInput
          value={question}
          onChangeText={setQuestion}
          placeholder={t('polls.questionPlaceholder')}
          placeholderTextColor={TEXT.faint}
          style={[styles.input, styles.questionInput]}
          maxLength={140}
          multiline
          autoFocus
        />

        <Text style={styles.label}>{t('polls.voteFor')}</Text>
        <View style={styles.segment}>
          {(['players', 'text'] as const).map(k => (
            <PressableScale key={k} style={[styles.segmentBtn, kind === k && styles.segmentOn]} scaleTo={0.96}
              onPress={() => setKind(k)}>
              <Text style={[styles.segmentText, kind === k && styles.segmentTextOn]}>
                {k === 'players' ? t('polls.teammates') : t('polls.ownAnswers')}
              </Text>
            </PressableScale>
          ))}
        </View>
        {kind === 'players' ? <Text style={styles.hint}>{t('polls.teammatesHint')}</Text> : null}

        {kind === 'text' && (
          <>
            {answers.map((value, i) => (
              <TextInput
                key={i}
                value={value}
                onChangeText={v => setAnswers(prev => prev.map((x, j) => (j === i ? v : x)))}
                placeholder={t('polls.answerPlaceholder', { n: i + 1 })}
                placeholderTextColor={TEXT.faint}
                style={styles.input}
                maxLength={60}
                returnKeyType="next"
              />
            ))}
            {answers.length < MAX_ANSWERS && (
              <PressableScale style={styles.add} scaleTo={0.96} onPress={() => setAnswers(a => [...a, ''])}>
                <Ionicons name="add" size={18} color={TEXT.secondary} />
                <Text style={styles.addText}>{t('polls.addAnswer')}</Text>
              </PressableScale>
            )}
          </>
        )}

        <Text style={styles.label}>{t('polls.votesAre')}</Text>
        <View style={styles.segment}>
          {[true, false].map(a => (
            <PressableScale key={String(a)} style={[styles.segmentBtn, anonymous === a && styles.segmentOn]} scaleTo={0.96}
              onPress={() => setAnonymous(a)}>
              <Text style={[styles.segmentText, anonymous === a && styles.segmentTextOn]}>
                {a ? t('polls.anonymous') : t('polls.withNames')}
              </Text>
            </PressableScale>
          ))}
        </View>
        <Text style={styles.hint}>{t(anonymous ? 'polls.anonHint' : 'polls.openHint')}</Text>

        <Text style={styles.label}>{t('polls.ends')}</Text>
        {/* iOS's own compact pickers: a date pill and a time pill, each opening
            the system calendar or wheel. Nothing to learn. */}
        <View style={styles.endRow}>
          <Ionicons name="time-outline" size={20} color={TEXT.secondary} />
          <View style={styles.flex} />
          <DateTimePicker
            value={ends}
            mode="datetime"
            display="compact"
            themeVariant="dark"
            accentColor={TEXT.primary}
            locale={localeTag()}
            minuteInterval={5}
            minimumDate={new Date(Date.now() + MIN_AHEAD_MS)}
            maximumDate={new Date(Date.now() + MAX_AHEAD_MS)}
            onChange={(_, d) => { if (d) setEnds(d); }}
          />
        </View>
      </ScrollView>

      <View style={[styles.footer, { paddingBottom: insets.bottom + 8 }]}>
        <PressableScale style={[styles.primary, !ready && styles.primaryOff]} scaleTo={0.97} haptic="none" disabled={!ready} onPress={create}>
          {saving ? <ActivityIndicator color={SURFACE.base} /> : <Text style={[styles.primaryText, !ready && styles.primaryTextOff]}>{t('polls.create')}</Text>}
        </PressableScale>
      </View>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: SURFACE.base },
  header: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingLeft: 24, paddingRight: 16, paddingTop: 22, paddingBottom: 10,
  },
  title: { fontFamily: DISPLAY_FONT, fontSize: 24, color: TEXT.primary, letterSpacing: -0.6 },
  close: {
    width: 32, height: 32, borderRadius: RADIUS.pill, backgroundColor: SURFACE.raised,
    alignItems: 'center', justifyContent: 'center',
  },

  body: { paddingHorizontal: 16, paddingBottom: 24, gap: 10 },
  input: {
    minHeight: 50, borderRadius: RADIUS.md, backgroundColor: SURFACE.raised,
    paddingHorizontal: 16, paddingVertical: 14, fontFamily: UI_FONT_REGULAR, fontSize: 16, color: TEXT.primary,
  },
  questionInput: { fontFamily: UI_FONT, fontSize: 18, minHeight: 80, textAlignVertical: 'top' },
  label: { fontFamily: UI_FONT, fontSize: 13, color: TEXT.tertiary, marginTop: 12, marginLeft: 4 },
  hint: { fontFamily: UI_FONT_REGULAR, fontSize: 13, color: TEXT.tertiary, marginLeft: 4 },

  segment: { flexDirection: 'row', gap: 6, padding: 4, borderRadius: RADIUS.pill, backgroundColor: SURFACE.raised },
  segmentBtn: { flex: 1, height: 40, borderRadius: RADIUS.pill, alignItems: 'center', justifyContent: 'center' },
  segmentOn: { backgroundColor: TEXT.primary },
  segmentText: { fontFamily: UI_FONT, fontSize: 14, color: TEXT.secondary },
  segmentTextOn: { color: SURFACE.base },

  add: { flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-start', paddingVertical: 10, paddingHorizontal: 8 },
  addText: { fontFamily: UI_FONT, fontSize: 15, color: TEXT.secondary },

  endRow: {
    minHeight: 56, borderRadius: RADIUS.md, backgroundColor: SURFACE.raised,
    paddingLeft: 16, paddingRight: 10, flexDirection: 'row', alignItems: 'center',
  },
  flex: { flex: 1 },

  footer: { paddingHorizontal: 8, paddingTop: 10, backgroundColor: SURFACE.base },
  primary: { height: 54, borderRadius: RADIUS.pill, backgroundColor: TEXT.primary, alignItems: 'center', justifyContent: 'center' },
  primaryText: { fontFamily: UI_FONT, fontSize: 16, color: SURFACE.base },
  // Colours, not opacity: PressableScale animates opacity itself.
  primaryOff: { backgroundColor: SURFACE.active },
  primaryTextOff: { color: TEXT.tertiary },
});
