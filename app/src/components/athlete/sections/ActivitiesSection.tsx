/**
 * ActivitiesSection — the index of the team's activities: one square tile per
 * activity, two to a row. Tapping a tile opens that activity's own screen,
 * where you take part and set things up.
 *
 * A tile is the raised card grey with a large outline icon, centred, and the
 * name below it. Colour stays out of it (matte, greyscale — see the
 * design system in CLAUDE.md). When something is waiting for you, a small
 * near-white count sits in the corner: "current" is drawn with brightness,
 * not colour.
 *
 * Raffles get a tile here when they are built — not before. A tile that leads
 * to nothing reads as a prototype.
 */
import React, { useCallback, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, RefreshControl, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { Ionicons } from '@expo/vector-icons';
import Svg, { Circle, Line, Path } from 'react-native-svg';
import PressableScale from '../../ui/PressableScale';
import Reveal from '../../ui/Reveal';
import { useAuth } from '../../../context/AuthContext';
import { usePolls } from '../usePolls';
import { useWheels } from '../useWheels';
import { SURFACE, TEXT, RADIUS } from '../../../utils/tokens';
import { DISPLAY_FONT, UI_FONT } from '../../../utils/type';
import type { AthleteStackParamList } from '../../../navigation/RootNavigator';

const PAD = 8;
const GAP = 8;
const TAB_BAR = 49;


export default function ActivitiesSection({ isActive }: { isActive?: boolean }) {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const { profile } = useAuth();
  const navigation = useNavigation<NativeStackNavigationProp<AthleteStackParamList>>();
  const { loaded, waiting, reload } = usePolls(isActive);
  const { pending } = useWheels();
  const [refreshing, setRefreshing] = useState(false);

  // Known from the window, not onLayout, so the first frame is already square.
  const tile = Math.floor((width - PAD * 2 - GAP) / 2);

  const mySpins = pending.filter(p => p.athleteId === profile?.id).length;

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await reload();
    setRefreshing(false);
  }, [reload]);

  return (
    <View style={styles.root}>
      <View style={styles.header}>
        <Text style={styles.headerTitle}>{t('activities.title')}</Text>
      </View>

      <Reveal ready={loaded}>
        <ScrollView
          showsVerticalScrollIndicator={false}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={TEXT.tertiary} />}
          contentContainerStyle={[styles.grid, { paddingBottom: insets.bottom + TAB_BAR + 24 }]}
        >
          <Tile
            size={tile}
            icon={s => <Ionicons name="hand-left-outline" size={s} color={TEXT.primary} />}
            title={t('polls.title')}
            count={waiting}
            onPress={() => navigation.navigate('Polls')}
          />
          <Tile
            size={tile}
            icon={s => <WheelIcon size={s} color={TEXT.primary} />}
            title={t('wheel.title')}
            count={mySpins}
            onPress={() => navigation.navigate('Wheels')}
          />
        </ScrollView>
      </Reveal>
    </View>
  );
}

function Tile({ size, icon, title, count, onPress }: {
  size: number; icon: (size: number) => React.ReactNode; title: string; count: number; onPress: () => void;
}) {
  return (
    <PressableScale style={[styles.tile, { width: size, height: size }]} scaleTo={0.97} haptic="soft" onPress={onPress}>
      {icon(Math.round(size * 0.3))}
      <Text style={styles.tileTitle} numberOfLines={1}>{title}</Text>
      {count > 0 ? (
        <View style={styles.count}>
          <Text style={styles.countText}>{count > 9 ? '9+' : count}</Text>
        </View>
      ) : null}
    </PressableScale>
  );
}

/**
 * A wheel of fortune, drawn in the same outline weight as Ionicons (a stroke
 * of 1/16 of the box): the rim, six segments, a hub, and the pointer on top.
 * No icon set has one that doesn't read as a steering wheel or a camera.
 */
function WheelIcon({ size, color }: { size: number; color: string }) {
  const sw = 32;            // Ionicons' outline stroke on its 512 grid
  const c = 256, r = 184;   // the wheel sits low, leaving room for the pointer
  const cy = 304;
  const spokes = Array.from({ length: 6 }, (_, i) => {
    const a = (Math.PI / 3) * i + Math.PI / 6;
    return { x: c + Math.cos(a) * r, y: cy + Math.sin(a) * r };
  });
  return (
    <Svg width={size} height={size} viewBox="0 0 512 512">
      <Circle cx={c} cy={cy} r={r} stroke={color} strokeWidth={sw} fill="none" />
      {spokes.map((p, i) => (
        <Line key={i} x1={c} y1={cy} x2={p.x} y2={p.y} stroke={color} strokeWidth={sw} strokeLinecap="round" />
      ))}
      <Circle cx={c} cy={cy} r={30} fill={color} />
      <Path d="M196 24 L316 24 L256 120 Z" fill={color} stroke={color} strokeWidth={16} strokeLinejoin="round" />
    </Svg>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, paddingTop: 4 },
  // Schedule's and Fines' header, so titles line up across tabs.
  header: { justifyContent: 'center', height: 44, paddingHorizontal: 20 },
  headerTitle: { fontFamily: DISPLAY_FONT, fontSize: 24, color: TEXT.primary, letterSpacing: -0.6 },

  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: GAP, paddingHorizontal: PAD, paddingTop: 14 },

  tile: {
    backgroundColor: SURFACE.raised, borderRadius: RADIUS.lg,
    alignItems: 'center', justifyContent: 'center', gap: 14, padding: 16,
  },
  // Something waiting for you: a near-white count in the corner.
  count: {
    position: 'absolute', top: 14, right: 14,
    minWidth: 24, height: 24, borderRadius: 12, paddingHorizontal: 7,
    backgroundColor: TEXT.primary, alignItems: 'center', justifyContent: 'center',
  },
  countText: { fontFamily: UI_FONT, fontSize: 13, color: SURFACE.base },
  tileTitle: { fontFamily: UI_FONT, fontSize: 17, color: TEXT.primary, letterSpacing: -0.2, textAlign: 'center' },
});
