/**
 * FineListScreen — what costs what, for everyone who is not the botsjef.
 *
 * Read only: the botsjef has the same list in GiveFineScreen, where tapping a
 * fine gives it and holding one changes it. Here nothing can be tapped, so the
 * rows are slim, the name and its price side by side, and the whole list fits
 * on a screen or two. Colours are the fine's own, as everywhere else.
 */
import React, { useEffect, useState } from 'react';
import { View, Text, StyleSheet, FlatList, ActivityIndicator } from 'react-native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Animated, { FadeIn } from 'react-native-reanimated';
import { Ionicons } from '@expo/vector-icons';
import { useTranslation } from 'react-i18next';
import PressableScale from '../../components/ui/PressableScale';
import { useAuth } from '../../context/AuthContext';
import { supabase } from '../../lib/supabase';
import { fineAccent } from '../../components/athlete/useFineBox';
import { priceText } from '../../utils/format';
import { SURFACE, TEXT, RADIUS } from '../../utils/tokens';
import { DISPLAY_FONT, UI_FONT, UI_FONT_REGULAR } from '../../utils/type';
import type { AthleteStackParamList } from '../../navigation/RootNavigator';

type Props = NativeStackScreenProps<AthleteStackParamList, 'FineList'>;

interface Rule { id: string; name: string; amount: number; unit: string | null; quantity: number | null; color: string | null }

export default function FineListScreen({ navigation }: Props) {
  const { t } = useTranslation();
  const { profile } = useAuth();
  const insets = useSafeAreaInsets();
  const [rules, setRules] = useState<Rule[] | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!profile?.club_id) return;
    let gone = false;
    (async () => {
      const { data, error } = await supabase.from('fine_rules').select('id, name, amount, unit, quantity, color')
        .eq('club_id', profile.club_id).eq('kind', 'manual').eq('active', true)
        .order('name');
      if (gone) return;
      // "No fines yet" is only true if the server said so.
      if (error) setFailed(true); else setRules(data as Rule[]);
    })();
    return () => { gone = true; };
  }, [profile?.club_id]);

  return (
    <View style={styles.root}>
      <View style={styles.header}>
        <Text style={styles.title}>{t('fines.fineList')}</Text>
        <PressableScale style={styles.close} scaleTo={0.9} onPress={() => navigation.goBack()}>
          <Ionicons name="close" size={18} color={TEXT.secondary} />
        </PressableScale>
      </View>

      {failed ? (
        <Text style={styles.empty}>{t('fines.fineListFailed')}</Text>
      ) : rules === null ? (
        <ActivityIndicator color={TEXT.tertiary} style={styles.loading} />
      ) : (
        <Animated.View style={styles.fill} entering={FadeIn.duration(200)}>
          <FlatList
            data={rules}
            keyExtractor={r => r.id}
            contentContainerStyle={[styles.list, { paddingBottom: insets.bottom + 16 }]}
            showsVerticalScrollIndicator={false}
            ListEmptyComponent={<Text style={styles.empty}>{t('fines.fineListEmpty')}</Text>}
            renderItem={({ item }) => {
              const accent = fineAccent(item.id, item.color);
              return (
                <View style={[styles.row, { backgroundColor: accent.quiet }]}>
                  <Text style={styles.name}>{item.name}</Text>
                  <Text style={[styles.price, { color: accent.ink }]}>{priceText(item)}</Text>
                </View>
              );
            }}
          />
        </Animated.View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: SURFACE.base },
  fill: { flex: 1 },
  header: {
    flexDirection: 'row', alignItems: 'center', gap: 6,
    paddingLeft: 24, paddingRight: 16, paddingTop: 22, paddingBottom: 14,
  },
  title: { flex: 1, fontFamily: DISPLAY_FONT, fontSize: 24, color: TEXT.primary, letterSpacing: -0.6 },
  close: {
    width: 32, height: 32, borderRadius: RADIUS.pill, backgroundColor: SURFACE.raised,
    alignItems: 'center', justifyContent: 'center',
  },
  loading: { marginTop: 40 },
  empty: {
    fontFamily: UI_FONT_REGULAR, fontSize: 15, color: TEXT.tertiary,
    textAlign: 'center', marginTop: 40, paddingHorizontal: 32,
  },
  list: { paddingHorizontal: 8, gap: 8 },
  row: {
    flexDirection: 'row', alignItems: 'center', gap: 16,
    borderRadius: RADIUS.lg, paddingVertical: 20, paddingHorizontal: 22,
  },
  name: { flex: 1, fontFamily: UI_FONT_REGULAR, fontSize: 17, color: TEXT.primary },
  // A long word of the botsjef's own may not push the name off the row.
  price: { flexShrink: 0, maxWidth: '50%', fontFamily: UI_FONT, fontSize: 17, textAlign: 'right' },
});
