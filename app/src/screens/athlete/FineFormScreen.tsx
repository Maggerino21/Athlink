/**
 * FineFormScreen — the botsjef's two small forms, a name and an amount each:
 *
 * - **A fine on the list** (`kind: 'rule'`). New from the "+ New fine" card at
 *   the end of Give a fine; change or remove by holding a fine card there.
 *   Removing only hides it (`active = false`): fines already given copy their
 *   name and amount, so neither an edit nor a removal rewrites history. The
 *   screen says so in one line, because people assume an edit reaches back.
 *   **It can cost something other than kr**: the chips under the amount are kr,
 *   the words this team has used, two suggestions, and one to type your own.
 *   Shots is there because Magne chose it (25 Dec 2026), knowing Apple may object
 *   to it (guideline 1.4.3). If a review does, take it out of `units` below.
 * - **The pot goal** (`kind: 'goal'`). From the pot card on the Fines tab.
 *   Written through `set_fine_goal`; an amount of 0 clears it.
 *
 * Rules are written straight to `fine_rules` — RLS lets the botsjef insert and
 * update there (no delete policy, on purpose). The goal goes through its
 * SECURITY DEFINER function like every other fine box write.
 *
 * A page sheet (`presentation: 'modal'`), like NewPoll: it takes the keyboard.
 */
import React, { useEffect, useRef, useState } from 'react';
import { View, Text, StyleSheet, TextInput, KeyboardAvoidingView, Alert, ActivityIndicator, Pressable } from 'react-native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';
import { Ionicons } from '@expo/vector-icons';
import PressableScale from '../../components/ui/PressableScale';
import haptics from '../../utils/haptics';
import { supabase } from '../../lib/supabase';
import { useAuth } from '../../context/AuthContext';
import { notifyFineBoxChanged } from '../../components/athlete/useFineBox';
import { capital } from '../../utils/format';
import { SURFACE, TEXT, RADIUS } from '../../utils/tokens';
import { DISPLAY_FONT, UI_FONT, UI_FONT_REGULAR, THIN_FONT, LIGHT_FONT } from '../../utils/type';
import type { AthleteStackParamList } from '../../navigation/RootNavigator';

type Props = NativeStackScreenProps<AthleteStackParamList, 'FineForm'>;

const MAX_AMOUNT = 100_000;
/** The app's error red (LandingScreen, GlassInput). */
const ERROR = '#E5484D';

export default function FineFormScreen({ navigation, route }: Props) {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const { profile } = useAuth();
  const p = route.params;
  const isGoal = p.kind === 'goal';
  const existing = isGoal ? !!p.amount : !!p.id;

  const [name, setName] = useState(isGoal ? p.label ?? '' : p.name ?? '');
  const [amount, setAmount] = useState(p.amount ? String(p.amount) : '');
  /** What it is paid in. Null is kr. */
  const [unit, setUnit] = useState<string | null>(p.kind === 'rule' ? p.unit ?? null : null);
  /** The word being typed under "Something else"; null when that is closed. */
  const [typing, setTyping] = useState<string | null>(null);
  const [used, setUsed] = useState<string[]>(p.kind === 'rule' && p.unit ? [p.unit] : []);
  const [saving, setSaving] = useState(false);
  const amountRef = useRef<React.ElementRef<typeof TextInput>>(null);

  const value = parseInt(amount, 10) || 0;
  const ready = value > 0 && value <= MAX_AMOUNT && (isGoal || name.trim().length > 0);

  // The words this team already fines in, so each is only typed once.
  useEffect(() => {
    if (isGoal || !profile?.club_id) return;
    supabase.from('fine_rules').select('unit').eq('club_id', profile.club_id).not('unit', 'is', null)
      .then(({ data }) => {
        const words = ((data ?? []) as { unit: string }[]).map(r => r.unit);
        setUsed(prev => unique([...prev, ...words]));
      });
  }, [isGoal, profile?.club_id]);
  const units = unique([...used, t('fineForm.unitPushups'), t('fineForm.unitShots')]);

  const pickUnit = (u: string | null) => {
    haptics.selection();
    setTyping(null);
    setUnit(u);
  };

  /** Close the typed word into a chip, picked. An empty one leaves things as they were. */
  const keepTyped = () => {
    const word = typing?.trim();
    if (word) {
      const known = units.find(u => u.toLowerCase() === word.toLowerCase());
      if (!known) setUsed(prev => [word, ...prev]);
      setUnit(known ?? word);
    }
    setTyping(null);
  };

  const done = () => {
    haptics.success();
    notifyFineBoxChanged();
    navigation.goBack();
  };

  const fail = (message: string) => {
    setSaving(false);
    haptics.error();
    Alert.alert(t('fineForm.failed'), message);
  };

  const save = async () => {
    if (!ready || saving || !profile?.club_id) return;
    setSaving(true);
    let error: { message: string } | null = null;
    // Save may be tapped with the word still in the field.
    const paidIn = typing?.trim() || unit;
    const price = paidIn
      ? { amount: 0, unit: paidIn, quantity: value }
      : { amount: value, unit: null, quantity: null };
    if (p.kind === 'goal') {
      ({ error } = await supabase.rpc('set_fine_goal', { p_amount: value, p_label: name.trim() }));
    } else if (p.id) {
      ({ error } = await supabase.from('fine_rules').update({ name: name.trim(), ...price }).eq('id', p.id));
    } else {
      ({ error } = await supabase.from('fine_rules').insert({
        club_id: profile.club_id, name: name.trim(), ...price, kind: 'manual', created_by: profile.id,
      }));
    }
    if (error) return fail(error.message);
    done();
  };

  const remove = () => {
    const title = isGoal ? t('fineForm.goalRemove') : t('fineForm.removeTitle', { name: p.kind === 'rule' ? p.name ?? '' : '' });
    const body = isGoal ? t('fineForm.goalRemoveBody') : t('fineForm.removeBody');
    Alert.alert(title, body, [
      { text: t('common.cancel'), style: 'cancel' },
      {
        text: isGoal ? t('fineForm.goalRemove') : t('fineForm.remove'),
        style: 'destructive',
        onPress: async () => {
          setSaving(true);
          const { error } = p.kind === 'goal'
            ? await supabase.rpc('set_fine_goal', { p_amount: 0, p_label: '' })
            : await supabase.from('fine_rules').update({ active: false }).eq('id', p.id!);
          if (error) return fail(error.message);
          done();
        },
      },
    ]);
  };

  const title = isGoal ? t('fineForm.goalTitle') : existing ? t('fineForm.editTitle') : t('fineForm.newTitle');
  const note = isGoal ? t('fineForm.goalNote') : existing ? t('fineForm.historyNote') : null;

  return (
    <KeyboardAvoidingView style={styles.root} behavior="padding">
      <View style={styles.header}>
        <Text style={styles.title}>{title}</Text>
        <PressableScale style={styles.close} scaleTo={0.9} onPress={() => navigation.goBack()}>
          <Ionicons name="close" size={18} color={TEXT.secondary} />
        </PressableScale>
      </View>

      <View style={styles.body}>
        <TextInput
          value={name}
          onChangeText={setName}
          placeholder={isGoal ? t('fineForm.goalPlaceholder') : t('fineForm.namePlaceholder')}
          placeholderTextColor={TEXT.faint}
          style={styles.input}
          maxLength={40}
          autoFocus={!existing}
          returnKeyType="next"
          onSubmitEditing={() => amountRef.current?.focus()}
        />

        {/* The amount, set large like the fine cards it becomes. */}
        {/* The whole card focuses the amount: the field itself is only as wide as its digits. */}
        <Pressable style={styles.amountCard} onPress={() => amountRef.current?.focus()}>
          <TextInput
            ref={amountRef}
            value={amount}
            onChangeText={v => setAmount(v.replace(/\D/g, '').slice(0, 6))}
            placeholder="0"
            placeholderTextColor={TEXT.faint}
            // As wide as its digits, so "kr" sits right after the figure.
            style={[styles.amount, { width: Math.max(1, amount.length) * 32 + 6 }]}
            keyboardType="number-pad"
            allowFontScaling={false}
          />
          <Text style={[styles.unit, styles.unitFit]} allowFontScaling={false} numberOfLines={1}>
            {typing?.trim() || unit || t('common.kr')}
          </Text>
        </Pressable>

        {!isGoal && (
          <View style={styles.chips}>
            <Chip label={t('common.kr')} on={typing === null && !unit} onPress={() => pickUnit(null)} />
            {units.map(u => (
              <Chip key={u} label={capital(u)} on={typing === null && unit === u} onPress={() => pickUnit(u)} />
            ))}
            {typing === null ? (
              <Chip label={t('fineForm.unitOther')} icon onPress={() => { haptics.selection(); setTyping(''); }} />
            ) : (
              <TextInput
                value={typing}
                onChangeText={setTyping}
                onBlur={keepTyped}
                onSubmitEditing={keepTyped}
                placeholder={t('fineForm.unitPlaceholder')}
                placeholderTextColor={TEXT.tertiary}
                style={styles.chipInput}
                maxLength={16}
                autoFocus
                autoCapitalize="none"
                returnKeyType="done"
              />
            )}
          </View>
        )}

        {note ? <Text style={styles.note}>{note}</Text> : null}

        {existing ? (
          <PressableScale style={styles.remove} scaleTo={0.96} haptic="none" onPress={remove}>
            <Text style={styles.removeText}>{isGoal ? t('fineForm.goalRemove') : t('fineForm.remove')}</Text>
          </PressableScale>
        ) : null}
      </View>

      <View style={[styles.footer, { paddingBottom: insets.bottom + 8 }]}>
        <PressableScale style={[styles.primary, !ready && styles.primaryOff]} scaleTo={0.97} haptic="none" disabled={!ready} onPress={save}>
          {saving ? <ActivityIndicator color={SURFACE.base} />
            : <Text style={[styles.primaryText, !ready && styles.primaryTextOff]}>{existing || isGoal ? t('fineForm.save') : t('fineForm.add')}</Text>}
        </PressableScale>
      </View>
    </KeyboardAvoidingView>
  );
}

/** Each word once, whatever its capitals; the first spelling stays. */
function unique(words: string[]): string[] {
  const seen = new Set<string>();
  return words.filter(w => {
    const key = w.toLowerCase();
    return seen.has(key) ? false : !!seen.add(key);
  });
}

function Chip({ label, on, icon, onPress }: { label: string; on?: boolean; icon?: boolean; onPress: () => void }) {
  return (
    <PressableScale style={[styles.chip, on && styles.chipOn]} scaleTo={0.95} haptic="none" onPress={onPress}>
      {icon ? <Ionicons name="add" size={16} color={TEXT.secondary} /> : null}
      <Text style={[styles.chipText, on && styles.chipTextOn]} numberOfLines={1}>{label}</Text>
    </PressableScale>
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

  body: { flex: 1, paddingHorizontal: 8, gap: 8 },
  input: {
    height: 56, borderRadius: RADIUS.md, backgroundColor: SURFACE.raised,
    paddingHorizontal: 18, fontFamily: UI_FONT, fontSize: 17, color: TEXT.primary,
  },
  amountCard: {
    flexDirection: 'row', alignItems: 'baseline', gap: 8,
    borderRadius: RADIUS.lg, backgroundColor: SURFACE.raised,
    paddingHorizontal: 22, paddingVertical: 14,
  },
  amount: {
    fontFamily: THIN_FONT, fontSize: 58, color: TEXT.primary, letterSpacing: -2,
    paddingVertical: 0,
  },
  unit: { fontFamily: LIGHT_FONT, fontSize: 20, color: TEXT.secondary },
  unitFit: { flexShrink: 1 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 4, marginHorizontal: 4 },
  chip: {
    flexDirection: 'row', alignItems: 'center', gap: 4, height: 38, paddingHorizontal: 16,
    borderRadius: RADIUS.pill, backgroundColor: SURFACE.raised,
  },
  chipOn: { backgroundColor: TEXT.primary },
  chipText: { fontFamily: UI_FONT, fontSize: 14, color: TEXT.secondary },
  chipTextOn: { color: SURFACE.base },
  chipInput: {
    height: 38, minWidth: 150, paddingHorizontal: 16, borderRadius: RADIUS.pill,
    backgroundColor: SURFACE.active, fontFamily: UI_FONT, fontSize: 14, color: TEXT.primary,
  },
  note: { fontFamily: UI_FONT_REGULAR, fontSize: 13, color: TEXT.tertiary, marginHorizontal: 12, marginTop: 4 },

  remove: { alignSelf: 'center', paddingVertical: 14, paddingHorizontal: 20, marginTop: 8 },
  removeText: { fontFamily: UI_FONT, fontSize: 15, color: ERROR },

  footer: { paddingHorizontal: 8, paddingTop: 10, backgroundColor: SURFACE.base },
  primary: { height: 54, borderRadius: RADIUS.pill, backgroundColor: TEXT.primary, alignItems: 'center', justifyContent: 'center' },
  primaryText: { fontFamily: UI_FONT, fontSize: 16, color: SURFACE.base },
  // Colours, not opacity: PressableScale animates opacity itself.
  primaryOff: { backgroundColor: SURFACE.active },
  primaryTextOff: { color: TEXT.tertiary },
});
