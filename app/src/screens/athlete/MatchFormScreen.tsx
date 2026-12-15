/**
 * MatchFormScreen — add or change a match. Anyone on the team may (decided
 * 2026-12-15): a cup team has no staff to type its fixtures in.
 *
 * Three things are asked for, because that is what a fixture is: who, home or
 * away, and kick-off. The pitch and a comment are optional. There is no meet
 * time or place (removed 2026-12-15 — Magne: one comment field is enough; "be
 * there at 17:00" goes in it). A match that already has a meet, from the old
 * web dashboard, keeps it: the form passes it through untouched.
 *
 * Writes go through `save_match` / `remove_match` (SECURITY DEFINER), like
 * every player write. A provider fixture (`source = 'api'`) keeps its
 * opponent, kick-off and home/away — the sync owns those — so the form shows
 * them but does not let them be changed.
 *
 * New from the + in Schedule's header or on a day card (kick-off already on
 * that day); edit from a match's sheet. A page sheet
 * (`presentation: 'modal'`): it holds a keyboard and scrolls.
 */
import React, { useEffect, useState } from 'react';
import {
  View, Text, StyleSheet, TextInput, KeyboardAvoidingView, ScrollView, Alert, ActivityIndicator,
} from 'react-native';
import DateTimePicker from '@react-native-community/datetimepicker';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';
import { Ionicons } from '@expo/vector-icons';
import PressableScale from '../../components/ui/PressableScale';
import haptics from '../../utils/haptics';
import { supabase } from '../../lib/supabase';
import { localeTag } from '../../utils/format';
import { notifyCalendarChanged } from '../../utils/calendarBus';
import { SURFACE, TEXT, RADIUS } from '../../utils/tokens';
import { DISPLAY_FONT, UI_FONT, UI_FONT_REGULAR } from '../../utils/type';
import type { AthleteStackParamList } from '../../navigation/RootNavigator';

type Props = NativeStackScreenProps<AthleteStackParamList, 'MatchForm'>;

/** The app's error red (LandingScreen, GlassInput, FineForm). */
const ERROR = '#E5484D';
/**
 * 18:00 on the day card's date, or tomorrow — a sensible first guess. Built
 * from the local date parts: `new Date('2026-12-16')` would be UTC midnight.
 */
function defaultKickoff(ymd?: string): Date {
  const d = new Date();
  if (ymd) {
    const [y, m, day] = ymd.split('-').map(Number);
    d.setFullYear(y, m - 1, day);
  } else {
    d.setDate(d.getDate() + 1);
  }
  d.setHours(18, 0, 0, 0);
  return d;
}

export default function MatchFormScreen({ navigation, route }: Props) {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const id = route.params?.id ?? null;
  const existing = !!id;

  const [loaded, setLoaded] = useState(!existing);
  const [fromProvider, setFromProvider] = useState(false);
  const [opponent, setOpponent] = useState('');
  const [isHome, setIsHome] = useState(true);
  const [kickoff, setKickoff] = useState<Date>(() => defaultKickoff(route.params?.date));
  const [location, setLocation] = useState('');
  // Not shown — kept so saving an old match does not wipe its meet.
  const [meet, setMeet] = useState<{ time: string | null; place: string | null }>({ time: null, place: null });
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);

  // Editing: read the row itself — the sheet it came from only has display strings.
  useEffect(() => {
    if (!id) return;
    (async () => {
      const { data, error } = await supabase
        .from('matches')
        .select('opponent, match_date, is_home, location, meet_time, meet_location, notes, source')
        .eq('id', id)
        .is('suppressed_at', null)
        .maybeSingle();
      if (error || !data) {
        Alert.alert(t('matchForm.failed'), error?.message ?? t('matchForm.gone'));
        navigation.goBack();
        return;
      }
      setOpponent(data.opponent ?? '');
      setIsHome(data.is_home !== false);
      setKickoff(new Date(data.match_date));
      setLocation(data.location ?? '');
      setMeet({ time: data.meet_time ?? null, place: data.meet_location ?? null });
      setNotes(data.notes ?? '');
      setFromProvider(data.source === 'api');
      setLoaded(true);
    })();
  }, [id]); // eslint-disable-line react-hooks/exhaustive-deps

  const ready = loaded && opponent.trim().length > 0;

  const fail = (message: string) => {
    setSaving(false);
    haptics.error();
    Alert.alert(t('matchForm.failed'), message);
  };

  // Opened over its match's sheet, both close: the sheet would show the old
  // fixture — or one that no longer exists.
  const done = () => {
    haptics.success();
    notifyCalendarChanged();
    navigation.pop(route.params?.fromSheet ? 2 : 1);
  };

  const save = async () => {
    if (!ready || saving) return;
    setSaving(true);
    const { error } = await supabase.rpc('save_match', {
      p_id: id,
      p_opponent: opponent.trim(),
      p_match_date: kickoff.toISOString(),
      p_is_home: isHome,
      p_location: location.trim() || null,
      p_meet_time: meet.time,
      p_meet_location: meet.place,
      p_notes: notes.trim() || null,
    });
    if (error) return fail(error.message);
    done();
  };

  const remove = () => {
    Alert.alert(
      t('matchForm.removeTitle', { opponent: opponent.trim() }),
      t('matchForm.removeBody'),
      [
        { text: t('common.cancel'), style: 'cancel' },
        {
          text: t('matchForm.remove'),
          style: 'destructive',
          onPress: async () => {
            setSaving(true);
            const { error } = await supabase.rpc('remove_match', { p_id: id });
            if (error) return fail(error.message);
            done();
          },
        },
      ],
    );
  };

  const picker = (value: Date, onChange: (d: Date) => void, disabled = false) => (
    <DateTimePicker
      value={value}
      mode="datetime"
      display="compact"
      themeVariant="dark"
      accentColor={TEXT.primary}
      locale={localeTag()}
      minuteInterval={5}
      disabled={disabled}
      onChange={(_, d) => { if (d) onChange(d); }}
    />
  );

  return (
    <KeyboardAvoidingView style={styles.root} behavior="padding">
      <View style={styles.header}>
        <Text style={styles.title}>{existing ? t('matchForm.editTitle') : t('matchForm.newTitle')}</Text>
        <PressableScale style={styles.close} scaleTo={0.9} onPress={() => navigation.goBack()}>
          <Ionicons name="close" size={18} color={TEXT.secondary} />
        </PressableScale>
      </View>

      {!loaded ? (
        <View style={styles.wait}><ActivityIndicator color={TEXT.tertiary} /></View>
      ) : (
        <ScrollView
          style={styles.flex}
          contentContainerStyle={styles.body}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="interactive"
        >
          <TextInput
            value={opponent}
            onChangeText={setOpponent}
            placeholder={t('matchForm.opponentPlaceholder')}
            placeholderTextColor={TEXT.faint}
            style={[styles.input, fromProvider && styles.locked]}
            editable={!fromProvider}
            maxLength={60}
            autoFocus={!existing}
            autoCapitalize="words"
            returnKeyType="done"
          />

          <View style={styles.segment}>
            {[true, false].map(home => (
              <PressableScale
                key={String(home)}
                style={[styles.segmentBtn, isHome === home && styles.segmentOn]}
                scaleTo={0.96}
                disabled={fromProvider}
                onPress={() => setIsHome(home)}
              >
                <Text style={[styles.segmentText, isHome === home && styles.segmentTextOn]}>
                  {home ? t('matchForm.home') : t('matchForm.away')}
                </Text>
              </PressableScale>
            ))}
          </View>

          <View style={styles.row}>
            <Ionicons name="football-outline" size={20} color={TEXT.secondary} />
            <Text style={styles.rowLabel}>{t('matchForm.kickoff')}</Text>
            <View style={styles.flex} />
            {picker(kickoff, setKickoff, fromProvider)}
          </View>

          <TextInput
            value={location}
            onChangeText={setLocation}
            placeholder={t('matchForm.locationPlaceholder')}
            placeholderTextColor={TEXT.faint}
            style={[styles.input, fromProvider && styles.locked]}
            editable={!fromProvider}
            maxLength={80}
            returnKeyType="done"
          />

          {fromProvider ? <Text style={styles.note}>{t('matchForm.providerNote')}</Text> : null}

          <TextInput
            value={notes}
            onChangeText={setNotes}
            placeholder={t('matchForm.notesPlaceholder')}
            placeholderTextColor={TEXT.faint}
            style={[styles.input, styles.notes]}
            maxLength={300}
            multiline
          />

          {existing ? (
            <PressableScale style={styles.remove} scaleTo={0.96} haptic="none" onPress={remove}>
              <Text style={styles.removeText}>{t('matchForm.remove')}</Text>
            </PressableScale>
          ) : null}
        </ScrollView>
      )}

      <View style={[styles.footer, { paddingBottom: insets.bottom + 8 }]}>
        <PressableScale style={[styles.primary, !ready && styles.primaryOff]} scaleTo={0.97} haptic="none" disabled={!ready} onPress={save}>
          {saving ? <ActivityIndicator color={SURFACE.base} />
            : <Text style={[styles.primaryText, !ready && styles.primaryTextOff]}>{existing ? t('matchForm.save') : t('matchForm.add')}</Text>}
        </PressableScale>
      </View>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: SURFACE.base },
  flex: { flex: 1 },
  wait: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  header: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingLeft: 24, paddingRight: 16, paddingTop: 22, paddingBottom: 10,
  },
  title: { fontFamily: DISPLAY_FONT, fontSize: 24, color: TEXT.primary, letterSpacing: -0.6 },
  close: {
    width: 32, height: 32, borderRadius: RADIUS.pill, backgroundColor: SURFACE.raised,
    alignItems: 'center', justifyContent: 'center',
  },

  body: { paddingHorizontal: 8, paddingBottom: 24, gap: 8 },
  input: {
    minHeight: 56, borderRadius: RADIUS.md, backgroundColor: SURFACE.raised,
    paddingHorizontal: 18, fontFamily: UI_FONT, fontSize: 17, color: TEXT.primary,
  },
  notes: { minHeight: 96, paddingTop: 17, paddingBottom: 17, textAlignVertical: 'top' },
  locked: { color: TEXT.secondary },

  segment: { flexDirection: 'row', gap: 6, padding: 4, borderRadius: RADIUS.pill, backgroundColor: SURFACE.raised },
  segmentBtn: { flex: 1, height: 44, borderRadius: RADIUS.pill, alignItems: 'center', justifyContent: 'center' },
  segmentOn: { backgroundColor: TEXT.primary },
  segmentText: { fontFamily: UI_FONT, fontSize: 15, color: TEXT.secondary },
  segmentTextOn: { color: SURFACE.base },

  row: {
    minHeight: 56, borderRadius: RADIUS.md, backgroundColor: SURFACE.raised,
    paddingLeft: 16, paddingRight: 10, flexDirection: 'row', alignItems: 'center', gap: 10,
  },
  rowLabel: { fontFamily: UI_FONT, fontSize: 16, color: TEXT.primary },

  note: { fontFamily: UI_FONT_REGULAR, fontSize: 13, color: TEXT.tertiary, marginHorizontal: 12 },

  remove: { alignSelf: 'center', paddingVertical: 14, paddingHorizontal: 20, marginTop: 8 },
  removeText: { fontFamily: UI_FONT, fontSize: 15, color: ERROR },

  footer: { paddingHorizontal: 8, paddingTop: 10, backgroundColor: SURFACE.base },
  primary: { height: 54, borderRadius: RADIUS.pill, backgroundColor: TEXT.primary, alignItems: 'center', justifyContent: 'center' },
  primaryText: { fontFamily: UI_FONT, fontSize: 16, color: SURFACE.base },
  // Colours, not opacity: PressableScale animates opacity itself.
  primaryOff: { backgroundColor: SURFACE.active },
  primaryTextOff: { color: TEXT.tertiary },
});
