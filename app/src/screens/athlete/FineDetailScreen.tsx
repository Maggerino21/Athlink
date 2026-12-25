/**
 * FineDetailScreen — one fine, opened by tapping it in Latest fines or on a
 * player's page. The botsjef removes it here, behind a visible button: it used
 * to be a long press, and nobody found it.
 *
 * A native sheet in the fine's own colour, like EventDetail — which also
 * explains why the ground is the full screen height. Content only: the grabber
 * and dismissal are Apple's.
 */
import React, { useState } from 'react';
import { View, Text, StyleSheet, Alert, Dimensions, ActivityIndicator } from 'react-native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useTranslation } from 'react-i18next';
import { Ionicons } from '@expo/vector-icons';
import PressableScale from '../../components/ui/PressableScale';
import haptics from '../../utils/haptics';
import { supabase } from '../../lib/supabase';
import { fineAccent, notifyFineBoxChanged } from '../../components/athlete/useFineBox';
import { kr, firstName, longDate, priceNumber, priceUnit } from '../../utils/format';
import { SURFACE, TEXT, RADIUS } from '../../utils/tokens';
import { DISPLAY_FONT, THIN_FONT, LIGHT_FONT, UI_FONT, UI_FONT_REGULAR } from '../../utils/type';
import type { AthleteStackParamList } from '../../navigation/RootNavigator';

type Props = NativeStackScreenProps<AthleteStackParamList, 'FineDetail'>;

/** Flat primitives, so it travels as a navigation param. */
export interface OpenFine {
  id: string;
  who: string;
  what: string;
  amount: number;
  note: string | null;
  createdAt: string;
  ruleId: string;
  color: string | null;
  /** Paid in something other than kr — see `Price`. */
  unit: string | null;
  quantity: number | null;
  doneAt: string | null;
}

const SCREEN_H = Dimensions.get('window').height;

/**
 * How much of the screen the sheet takes: what it holds, in points, over the
 * screen's height. A formSheet needs its detent before anything is measured, so
 * the note's lines are estimated from its length.
 */
export function fineSheetDetent(fine: OpenFine, canRemove: boolean): number {
  const noteLines = fine.note ? Math.min(4, Math.ceil(fine.note.length / 36)) : 0;
  const height = 240
    + (fine.what.length > 28 ? 18 : 0)
    + (noteLines ? 14 + noteLines * 22 : 0)
    + (canRemove ? 78 : 0)
    + (canRemove && fine.unit ? 60 : 0)
    + (fine.doneAt ? 26 : 0);
  return Math.min(0.9, height / SCREEN_H);
}

export default function FineDetailScreen({ navigation, route }: Props) {
  const { t } = useTranslation();
  const { fine, canRemove } = route.params;
  const accent = fineAccent(fine.ruleId, fine.color);
  const [busy, setBusy] = useState(false);

  /** Cakes and push-ups are not paid, they are done: the botsjef says when. */
  const setDone = async (done: boolean) => {
    setBusy(true);
    const { error } = await supabase.rpc('set_fine_done', { p_fine_id: fine.id, p_done: done });
    if (error) {
      setBusy(false);
      haptics.error();
      Alert.alert(t('pay.failed'), error.message);
      return;
    }
    if (done) haptics.success(); else haptics.soft();
    notifyFineBoxChanged();
    navigation.goBack();
  };

  const remove = () => {
    haptics.medium();
    Alert.alert(
      t('fines.removeFineTitle'),
      fine.unit
        ? t('fines.removeThingBody', { name: firstName(fine.who) })
        : t('fines.removeFineBody', { name: firstName(fine.who), amount: kr(fine.amount) }),
      [
        { text: t('common.cancel'), style: 'cancel' },
        {
          text: t('fines.removeFine'),
          style: 'destructive',
          onPress: async () => {
            setBusy(true);
            const { error } = await supabase.rpc('void_fine', { p_fine_id: fine.id });
            if (error) {
              setBusy(false);
              haptics.error();
              Alert.alert(t('pay.failed'), error.message);
              return;
            }
            haptics.success();
            notifyFineBoxChanged();
            navigation.goBack();
          },
        },
      ],
    );
  };

  return (
    <View style={[styles.root, { backgroundColor: accent.fill }]}>
      <Text style={[styles.what, { color: accent.ink }]} numberOfLines={2}>{fine.what.toUpperCase()}</Text>
      <Text style={styles.who} numberOfLines={1}>{fine.who}</Text>
      <View style={styles.amountRow}>
        <Text style={styles.amount} allowFontScaling={false}>{kr(priceNumber(fine))}</Text>
        <Text style={styles.unit} allowFontScaling={false}>{priceUnit(fine)}</Text>
      </View>
      <Text style={styles.when}>{longDate(fine.createdAt)}</Text>
      {fine.note ? <Text style={styles.note} numberOfLines={4}>{fine.note}</Text> : null}

      {fine.doneAt ? (
        <View style={styles.doneRow}>
          <Ionicons name="checkmark" size={16} color={TEXT.primary} />
          <Text style={styles.doneText}>{t('fines.isDone')}</Text>
        </View>
      ) : null}

      {canRemove && fine.unit ? (
        <>
          <PressableScale style={styles.remove} scaleTo={0.97} haptic="none" onPress={busy ? undefined : () => setDone(!fine.doneAt)}>
            {busy
              ? <ActivityIndicator color={SURFACE.base} />
              : <Text style={styles.removeText}>{fine.doneAt ? t('fines.notDone') : t('fines.markDone')}</Text>}
          </PressableScale>
          <PressableScale style={styles.quietRemove} scaleTo={0.97} haptic="none" onPress={busy ? undefined : remove}>
            <Text style={styles.quietRemoveText}>{t('fines.removeFine')}</Text>
          </PressableScale>
        </>
      ) : null}

      {canRemove && !fine.unit && (
        <PressableScale style={styles.remove} scaleTo={0.97} haptic="none" onPress={busy ? undefined : remove}>
          {busy
            ? <ActivityIndicator color={SURFACE.base} />
            : <Text style={styles.removeText}>{t('fines.removeFine')}</Text>}
        </PressableScale>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { height: SCREEN_H, paddingHorizontal: 24, paddingTop: 34 },
  what: { fontFamily: UI_FONT, fontSize: 13, letterSpacing: 1.3 },
  who: { fontFamily: DISPLAY_FONT, fontSize: 26, color: TEXT.primary, letterSpacing: -0.6, marginTop: 6 },
  amountRow: { flexDirection: 'row', alignItems: 'baseline', gap: 6, marginTop: 10 },
  amount: { fontFamily: THIN_FONT, fontSize: 60, lineHeight: 66, color: TEXT.primary, letterSpacing: -2.4 },
  unit: { fontFamily: LIGHT_FONT, fontSize: 20, color: TEXT.primary },
  when: { fontFamily: UI_FONT_REGULAR, fontSize: 15, color: TEXT.secondary, marginTop: 6 },
  note: { fontFamily: UI_FONT_REGULAR, fontSize: 16, lineHeight: 22, color: TEXT.primary, marginTop: 14 },
  remove: {
    height: 52, borderRadius: RADIUS.pill, backgroundColor: TEXT.primary,
    alignItems: 'center', justifyContent: 'center', marginTop: 26,
  },
  quietRemove: { height: 48, alignItems: 'center', justifyContent: 'center', marginTop: 6 },
  quietRemoveText: { fontFamily: UI_FONT, fontSize: 15, color: TEXT.primary },
  doneRow: { flexDirection: 'row', alignItems: 'center', gap: 5, marginTop: 8 },
  doneText: { fontFamily: UI_FONT, fontSize: 15, color: TEXT.primary },
  removeText: { fontFamily: UI_FONT, fontSize: 16, color: SURFACE.base },
});
