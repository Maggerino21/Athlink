/**
 * PlayerFinesScreen — one player's fines. Opened by tapping them on the
 * leaderboard; anyone in the team can look at anyone.
 *
 * The three figures mean what they mean on the Fines tab: fined and paid are
 * this season, what they owe spans all seasons. The list is every fine, newest
 * first, so it explains a debt from an earlier season too.
 *
 * The botsjef also gets their two actions here. Removing a fine is on the fine
 * itself (FineDetail). A page sheet, because it scrolls — see GiveFineScreen.
 */
import React, { useCallback, useEffect, useState } from 'react';
import { View, Text, StyleSheet, FlatList } from 'react-native';
import Animated, { FadeIn, FadeOut, LinearTransition } from 'react-native-reanimated';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';
import { Ionicons } from '@expo/vector-icons';
import PressableScale from '../../components/ui/PressableScale';
import Reveal from '../../components/ui/Reveal';
import { supabase } from '../../lib/supabase';
import { useAuth } from '../../context/AuthContext';
import { onFineBoxChanged, ruleColor, type RuleRef, type Tally } from '../../components/athlete/useFineBox';
import { recordPayment } from '../../components/athlete/recordPayment';
import type { OpenFine } from './FineDetailScreen';
import { kr, dayMonth, priceText, capital } from '../../utils/format';
import { SURFACE, TEXT, RADIUS } from '../../utils/tokens';
import { DISPLAY_FONT, THIN_FONT, LIGHT_FONT, UI_FONT, UI_FONT_REGULAR } from '../../utils/type';
import type { AthleteStackParamList } from '../../navigation/RootNavigator';

type Props = NativeStackScreenProps<AthleteStackParamList, 'PlayerFines'>;

interface Page {
  fines: OpenFine[];
  fined: number;
  paid: number;
  owed: number;
  /** Everything that is not kr: how many are left of each. */
  things: Tally[];
  /** The one looking runs the fine box. */
  isFineManager: boolean;
  /** Still in the team. Someone who left can pay, but not be fined. */
  active: boolean;
}

type FineRow = {
  id: string; name: string; amount: number; note: string | null; created_at: string;
  unit: string | null; quantity: number | null; done_at: string | null;
  season_id: string; rule_id: string | null; rule: RuleRef | RuleRef[] | null;
};

const sum = (rows: { amount: number }[]) => rows.reduce((n, r) => n + r.amount, 0);

export default function PlayerFinesScreen({ navigation, route }: Props) {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const { profile } = useAuth();
  const { id, name } = route.params;
  const [page, setPage] = useState<Page | null>(null);
  const [failed, setFailed] = useState(false);

  const load = useCallback(async () => {
    if (!profile?.club_id) return;
    const [club, season, player, fines, pays] = await Promise.all([
      supabase.from('clubs').select('fine_manager_id').eq('id', profile.club_id).maybeSingle(),
      supabase.from('fine_seasons').select('id').eq('club_id', profile.club_id).is('ended_at', null).maybeSingle(),
      supabase.from('profiles').select('removed_at').eq('id', id).maybeSingle(),
      supabase.from('fines')
        .select('id, name, amount, note, created_at, unit, quantity, done_at, season_id, rule_id, rule:fine_rules(color)')
        .eq('athlete_id', id).is('voided_at', null).order('created_at', { ascending: false }),
      supabase.from('fine_payments').select('amount, season_id').eq('athlete_id', id),
    ]);
    // A failed refresh keeps what is on screen.
    if ([club, season, player, fines, pays].some(r => r.error)) { setFailed(true); return; }
    setFailed(false);

    const rows = (fines.data ?? []) as FineRow[];
    const paid = (pays.data ?? []) as { amount: number; season_id: string }[];
    const open = season.data?.id;
    const left = new Map<string, number>();
    for (const f of rows) {
      if (f.unit) left.set(f.unit, (left.get(f.unit) ?? 0) + (f.done_at ? 0 : f.quantity ?? 0));
    }
    setPage({
      fines: rows.map(f => ({
        id: f.id, who: name, what: f.name, amount: f.amount, note: f.note,
        createdAt: f.created_at, ruleId: f.rule_id ?? f.id, color: ruleColor(f.rule),
        unit: f.unit, quantity: f.quantity, doneAt: f.done_at,
      })),
      fined: sum(rows.filter(f => f.season_id === open)),
      paid: sum(paid.filter(p => p.season_id === open)),
      owed: Math.max(0, sum(rows) - sum(paid)),
      things: [...left].map(([unit, count]) => ({ unit, count })),
      isFineManager: club.data?.fine_manager_id === profile.id,
      active: !!player.data && !player.data.removed_at,
    });
  }, [profile?.club_id, profile?.id, id, name]);

  useEffect(() => { load(); }, [load]);
  // A fine given, removed or paid from a sheet on top of this one.
  useEffect(() => onFineBoxChanged(load), [load]);

  return (
    <View style={styles.root}>
      <View style={styles.header}>
        <Text style={styles.title} numberOfLines={1}>{name}</Text>
        <PressableScale style={styles.close} scaleTo={0.9} onPress={() => navigation.goBack()}>
          <Ionicons name="close" size={18} color={TEXT.secondary} />
        </PressableScale>
      </View>

      {failed && !page ? (
        <PressableScale style={styles.retry} scaleTo={0.97} onPress={load}>
          <Text style={styles.empty}>{t('fines.loadFailed')}</Text>
        </PressableScale>
      ) : (
      <Reveal ready={!!page}>
        {page && (
          <>
            <FlatList
              data={page.fines}
              keyExtractor={f => f.id}
              showsVerticalScrollIndicator={false}
              contentContainerStyle={[styles.list, { paddingBottom: page.isFineManager ? 16 : insets.bottom + 16 }]}
              ListHeaderComponent={
                <>
                  <View style={styles.figures}>
                    <Figure label={t('fines.fined')} amount={page.fined} />
                    <Figure label={t('fines.paidShort')} amount={page.paid} />
                    <Figure label={t('fines.owesShort')} amount={page.owed} />
                  </View>
                  {page.things.length > 0 && (
                    <View style={styles.things}>
                      {page.things.map(x => (
                        <View key={x.unit} style={styles.thing}>
                          <Text style={styles.thingName} numberOfLines={1}>{capital(x.unit)}</Text>
                          <Text style={[styles.thingLeft, x.count > 0 && styles.thingOpen]}>
                            {x.count > 0 ? t('fines.left', { number: x.count }) : t('fines.isDone')}
                          </Text>
                        </View>
                      ))}
                    </View>
                  )}
                  <Text style={styles.section}>{t('fines.allFines')}</Text>
                </>
              }
              ListEmptyComponent={<Text style={styles.empty}>{t('fines.playerNoFines')}</Text>}
              renderItem={({ item }) => (
                <Animated.View entering={FadeIn.duration(180)} exiting={FadeOut.duration(140)} layout={LinearTransition.duration(220)}>
                  <PressableScale
                    style={styles.card}
                    scaleTo={0.985}
                    dim={false}
                    haptic="soft"
                    onPress={() => navigation.navigate('FineDetail', { fine: item, canRemove: page.isFineManager })}
                  >
                    <View style={styles.cardText}>
                      <Text style={styles.what} numberOfLines={1}>{item.what}</Text>
                      <Text style={styles.when} numberOfLines={1}>
                        {[dayMonth(item.createdAt), item.doneAt ? t('fines.isDone') : null, item.note].filter(Boolean).join('  ·  ')}
                      </Text>
                    </View>
                    <Text style={styles.amount} allowFontScaling={false}>{priceText(item)}</Text>
                  </PressableScale>
                </Animated.View>
              )}
            />

            {page.isFineManager && (
              <View style={[styles.bottom, { paddingBottom: insets.bottom + 8 }]}>
                <PressableScale
                  style={styles.secondary}
                  scaleTo={0.97}
                  haptic="none"
                  onPress={() => recordPayment(t, { id, name, owed: page.owed })}
                >
                  <Text style={styles.secondaryText} numberOfLines={1} adjustsFontSizeToFit>{t('fines.recordPayment')}</Text>
                </PressableScale>
                {page.active && (
                  <PressableScale
                    style={styles.primary}
                    scaleTo={0.97}
                    haptic="medium"
                    onPress={() => navigation.navigate('GiveFine', { playerId: id })}
                  >
                    <Text style={styles.primaryText} numberOfLines={1} adjustsFontSizeToFit>{t('fines.giveFine')}</Text>
                  </PressableScale>
                )}
              </View>
            )}
          </>
        )}
      </Reveal>
      )}
    </View>
  );
}

function Figure({ label, amount }: { label: string; amount: number }) {
  const { t } = useTranslation();
  return (
    <View style={styles.figureCard}>
      <Text style={styles.figureLabel} numberOfLines={1}>{label}</Text>
      <View style={styles.figureRow}>
        <Text style={styles.figure} allowFontScaling={false} numberOfLines={1} adjustsFontSizeToFit>{kr(amount)}</Text>
        <Text style={styles.figureUnit} allowFontScaling={false}>{t('common.kr')}</Text>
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
  title: { flex: 1, fontFamily: DISPLAY_FONT, fontSize: 24, color: TEXT.primary, letterSpacing: -0.6 },
  close: {
    width: 32, height: 32, borderRadius: RADIUS.pill, backgroundColor: SURFACE.raised,
    alignItems: 'center', justifyContent: 'center',
  },

  list: { paddingHorizontal: 8, paddingTop: 6, gap: 8 },
  figures: { flexDirection: 'row', gap: 8 },
  figureCard: { flex: 1, borderRadius: RADIUS.lg, backgroundColor: SURFACE.raised, padding: 16 },
  figureLabel: { fontFamily: UI_FONT_REGULAR, fontSize: 14, color: TEXT.primary },
  figureRow: { flexDirection: 'row', alignItems: 'baseline', gap: 4, marginTop: 6 },
  // No lineHeight: fitted text with a fixed one can draw at 4pt on Fabric.
  figure: { flexShrink: 1, fontFamily: THIN_FONT, fontSize: 32, color: TEXT.primary, letterSpacing: -1 },
  figureUnit: { fontFamily: LIGHT_FONT, fontSize: 14, color: TEXT.primary },
  things: { marginTop: 8, borderRadius: RADIUS.lg, backgroundColor: SURFACE.raised, paddingHorizontal: 18, paddingVertical: 8 },
  thing: { flexDirection: 'row', justifyContent: 'space-between', gap: 12, paddingVertical: 9 },
  thingName: { flex: 1, fontFamily: UI_FONT_REGULAR, fontSize: 15, color: TEXT.primary },
  thingLeft: { fontFamily: UI_FONT_REGULAR, fontSize: 15, color: TEXT.tertiary },
  thingOpen: { color: TEXT.primary },
  section: { fontFamily: UI_FONT_REGULAR, fontSize: 14, color: TEXT.primary, marginTop: 20, marginBottom: 4, marginLeft: 12 },
  empty: { fontFamily: UI_FONT_REGULAR, fontSize: 16, color: TEXT.secondary, textAlign: 'center', marginTop: 28 },
  retry: { paddingHorizontal: 24 },

  card: {
    flexDirection: 'row', alignItems: 'center', gap: 12,
    borderRadius: RADIUS.lg, backgroundColor: SURFACE.raised, paddingHorizontal: 18, paddingVertical: 14,
  },
  cardText: { flex: 1 },
  what: { fontFamily: LIGHT_FONT, fontSize: 20, lineHeight: 25, color: TEXT.primary, letterSpacing: -0.3 },
  when: { fontFamily: UI_FONT_REGULAR, fontSize: 14, color: TEXT.secondary, marginTop: 2 },
  amount: { fontFamily: LIGHT_FONT, fontSize: 20, lineHeight: 25, color: TEXT.primary },

  bottom: { flexDirection: 'row', gap: 8, paddingHorizontal: 8, paddingTop: 12, backgroundColor: SURFACE.base },
  primary: {
    flex: 1, height: 54, borderRadius: RADIUS.pill, backgroundColor: TEXT.primary,
    alignItems: 'center', justifyContent: 'center', paddingHorizontal: 14,
  },
  primaryText: { fontFamily: UI_FONT, fontSize: 16, color: SURFACE.base },
  secondary: {
    flex: 1, height: 54, borderRadius: RADIUS.pill, backgroundColor: SURFACE.raised,
    alignItems: 'center', justifyContent: 'center', paddingHorizontal: 14,
  },
  secondaryText: { fontFamily: UI_FONT, fontSize: 16, color: TEXT.primary },
});
