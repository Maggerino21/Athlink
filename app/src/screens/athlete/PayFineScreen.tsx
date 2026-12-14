/**
 * PayFineScreen — every fine you still owe, and how to settle them.
 *
 * The cards are `GiveFineScreen`'s fine cards: the fine's own colour as the
 * fill, the name in caps, the amount set large and thin. A player sees the same
 * object when a fine is handed out and when it is paid.
 *
 * **Which fines are unpaid is derived, not stored.** `fine_payments` records
 * amounts, not settlements of particular fines, so payments cover the oldest
 * fines first and the rest are listed here — see `outstanding` in `useFineBox`.
 * The list therefore always adds up to "Du skylder".
 *
 * **Paying is by hand until Stripe/Vipps payments exist.** Vipps has no link
 * that opens a payment to a private person with the amount filled in (tested
 * 2026-12-11 — see CLAUDE.md). So the button copies the botsjef's Vipps number
 * and opens Vipps; the player sends the money there, comes back and taps
 * "I've paid". That files a claim (`claim_fine_payment`), and the botsjef
 * confirms it on the Fines tab before it counts. A player pays everything they
 * owe at once — payments settle oldest first anyway.
 *
 * A page sheet (`presentation: 'modal'`) — it scrolls, and it has a close
 * button because page sheets have no grabber. See GiveFineScreen.
 */
import React, { useState } from 'react';
import { View, Text, StyleSheet, ScrollView, Linking, Alert, ActivityIndicator } from 'react-native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';
import { Ionicons } from '@expo/vector-icons';
import * as Clipboard from 'expo-clipboard';
import PressableScale from '../../components/ui/PressableScale';
import haptics from '../../utils/haptics';
import { supabase } from '../../lib/supabase';
import { useFineBox, fineAccent, notifyFineBoxChanged, type UnpaidFine } from '../../components/athlete/useFineBox';
import { dayMonth } from '../../utils/format';
import { SURFACE, TEXT, RADIUS } from '../../utils/tokens';
import { DISPLAY_FONT, THIN_FONT, LIGHT_FONT, UI_FONT, UI_FONT_REGULAR } from '../../utils/type';
import type { AthleteStackParamList } from '../../navigation/RootNavigator';

type Props = NativeStackScreenProps<AthleteStackParamList, 'PayFine'>;

const PAD = 8;

/** 6450 → "6 450". Norwegian grouping, which is a space. */
function kr(n: number): string {
  return n.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
}

/** 91234567 → "912 34 567", the way Norwegians write a mobile number. */
function phone(n: string): string {
  return n.length === 8 ? `${n.slice(0, 3)} ${n.slice(3, 5)} ${n.slice(5)}` : n;
}

export default function PayFineScreen({ navigation }: Props) {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const { box } = useFineBox();
  const [busy, setBusy] = useState(false);

  const unpaid = box.unpaid ?? [];
  const claim = box.myClaim ?? null;
  // The botsjef owes fines like anyone else, and "pay yourself" is not a
  // sentence — they pay into the box.
  const to = box.isFineManager ? null : box.managerName;
  const who = to ?? t('pay.toBox');
  const number = box.isFineManager ? null : box.vippsNumber;

  const openVipps = async () => {
    haptics.soft();
    if (number) await Clipboard.setStringAsync(number);
    try {
      await Linking.openURL('vipps://');
    } catch {
      Alert.alert(t('pay.noVipps'));
    }
  };

  const markPaid = async () => {
    setBusy(true);
    const { error } = await supabase.rpc('claim_fine_payment', { p_amount: box.owed });
    setBusy(false);
    if (error) {
      haptics.error();
      Alert.alert(t('pay.failed'), error.message);
      return;
    }
    haptics.success();
    notifyFineBoxChanged();
  };

  const takeBack = async () => {
    if (!claim) return;
    setBusy(true);
    await supabase.rpc('cancel_fine_payment_claim', { p_claim_id: claim.id });
    setBusy(false);
    haptics.soft();
    notifyFineBoxChanged();
  };

  return (
    <View style={styles.root}>
      <View style={styles.header}>
        <View style={styles.headerText}>
          <Text style={styles.title}>{t('pay.title')}</Text>
          <Text style={styles.subtitle} numberOfLines={1}>
            {to ? t('pay.toPerson', { name: to }) : t('pay.toBox')}
          </Text>
        </View>
        <PressableScale style={styles.close} scaleTo={0.9} onPress={() => navigation.goBack()}>
          <Ionicons name="close" size={18} color={TEXT.secondary} />
        </PressableScale>
      </View>

      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={styles.list}>
        {unpaid.length === 0 ? (
          <Text style={styles.empty}>{t('pay.nothing')}</Text>
        ) : (
          unpaid.map(fine => <FineCard key={fine.id} fine={fine} />)
        )}
      </ScrollView>

      {claim ? (
        // Already said "I've paid": nothing to do but wait for the botsjef.
        <View style={[styles.bottom, { paddingBottom: insets.bottom + 8 }]}>
          <View style={styles.waiting}>
            <Text style={styles.waitingText}>
              {t('pay.waiting', { name: who, amount: kr(claim.amount) })}
            </Text>
            <Text style={styles.note}>{t('pay.waitingNote')}</Text>
          </View>
          <PressableScale style={styles.secondary} scaleTo={0.97} haptic="none" onPress={takeBack}>
            <Text style={styles.secondaryText}>{t('pay.takeBack')}</Text>
          </PressableScale>
        </View>
      ) : unpaid.length > 0 ? (
        <View style={[styles.bottom, { paddingBottom: insets.bottom + 8 }]}>
          <Text style={styles.sum}>
            {to ? t('pay.amountTo', { amount: kr(box.owed), name: to }) : t('pay.amountToBox', { amount: kr(box.owed) })}
          </Text>
          {number ? <Text style={styles.number}>{t('pay.vippsNumber', { number: phone(number) })}</Text> : null}
          <Text style={styles.note}>
            {number || !to ? t('pay.howItWorks', { name: who }) : t('pay.noNumber', { name: to })}
          </Text>

          {number ? (
            <PressableScale style={styles.vipps} scaleTo={0.97} haptic="none" onPress={openVipps}>
              <Text style={styles.vippsText}>{t('pay.copyAndOpen')}</Text>
            </PressableScale>
          ) : null}
          <PressableScale
            style={number ? styles.secondary : styles.vipps}
            scaleTo={0.97}
            haptic="none"
            onPress={busy ? undefined : markPaid}
          >
            {busy ? (
              <ActivityIndicator color={number ? TEXT.primary : SURFACE.base} />
            ) : (
              <Text style={number ? styles.secondaryText : styles.vippsText}>
                {t('pay.iPaid', { amount: kr(box.owed) })}
              </Text>
            )}
          </PressableScale>
        </View>
      ) : null}
    </View>
  );
}

/** One outstanding fine, wearing its own colour. */
function FineCard({ fine }: { fine: UnpaidFine }) {
  const accent = fineAccent(fine.ruleId, fine.color);
  return (
    <View style={[styles.card, { backgroundColor: accent.quiet }]}>
      <Text style={[styles.name, { color: accent.ink }]} numberOfLines={2}>{fine.name.toUpperCase()}</Text>
      <Text style={styles.when} numberOfLines={1}>
        {[dayMonth(fine.createdAt), fine.note].filter(Boolean).join('  ·  ')}
      </Text>
      <View style={styles.amountRow}>
        <Text style={styles.amount} allowFontScaling={false}>{kr(fine.amount)}</Text>
        <Text style={styles.unit} allowFontScaling={false}>kr</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: SURFACE.base },

  header: {
    flexDirection: 'row', alignItems: 'center', gap: 12,
    paddingLeft: 24, paddingRight: 16, paddingTop: 22, paddingBottom: 14,
  },
  headerText: { flex: 1 },
  title: { fontFamily: DISPLAY_FONT, fontSize: 24, color: TEXT.primary, letterSpacing: -0.6 },
  subtitle: { fontFamily: UI_FONT_REGULAR, fontSize: 14, color: TEXT.secondary, marginTop: 2 },
  close: {
    width: 32, height: 32, borderRadius: RADIUS.pill,
    backgroundColor: SURFACE.raised,
    alignItems: 'center', justifyContent: 'center',
  },

  list: { paddingHorizontal: PAD, paddingBottom: 16, gap: 8 },
  empty: {
    fontFamily: UI_FONT_REGULAR, fontSize: 16, color: TEXT.secondary,
    textAlign: 'center', marginTop: 40,
  },

  card: {
    borderRadius: RADIUS.lg,
    paddingHorizontal: 22, paddingTop: 20, paddingBottom: 18,
  },
  name: { fontFamily: UI_FONT, fontSize: 13, letterSpacing: 1.3, color: TEXT.primary },
  when: { fontFamily: UI_FONT_REGULAR, fontSize: 13, color: TEXT.secondary, marginTop: 3 },
  amountRow: { flexDirection: 'row', alignItems: 'baseline', gap: 6, marginTop: 10 },
  amount: {
    fontFamily: THIN_FONT, fontSize: 52, lineHeight: 56,
    color: TEXT.primary, letterSpacing: -2,
  },
  unit: { fontFamily: LIGHT_FONT, fontSize: 18, color: TEXT.primary },

  bottom: { paddingHorizontal: PAD, paddingTop: 14, gap: 10, backgroundColor: SURFACE.base },
  sum: { fontFamily: DISPLAY_FONT, fontSize: 22, color: TEXT.primary, textAlign: 'center', letterSpacing: -0.4 },
  number: { fontFamily: UI_FONT, fontSize: 16, color: TEXT.secondary, textAlign: 'center' },
  vipps: {
    height: 54, borderRadius: RADIUS.pill, backgroundColor: TEXT.primary,
    alignItems: 'center', justifyContent: 'center',
  },
  vippsText: { fontFamily: UI_FONT, fontSize: 16, color: SURFACE.base },
  secondary: {
    height: 54, borderRadius: RADIUS.pill, backgroundColor: SURFACE.raised,
    alignItems: 'center', justifyContent: 'center',
  },
  secondaryText: { fontFamily: UI_FONT, fontSize: 16, color: TEXT.primary },
  waiting: { backgroundColor: SURFACE.raised, borderRadius: RADIUS.lg, padding: 18, gap: 6 },
  waitingText: { fontFamily: UI_FONT, fontSize: 16, color: TEXT.primary, textAlign: 'center' },
  note: {
    fontFamily: UI_FONT_REGULAR, fontSize: 13, lineHeight: 18,
    color: TEXT.tertiary, textAlign: 'center', paddingHorizontal: 20,
  },
});
