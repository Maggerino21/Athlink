/**
 * TypingBubble — three dots breathing in a bubble at the foot of the thread,
 * with the discs and first names of whoever is typing.
 *
 * It opens its own height, so the thread slides up to make room, and closes the
 * same way. Everything runs on the UI thread.
 */
import React, { useEffect, useRef } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Animated, {
  Easing, useAnimatedStyle, useSharedValue, withDelay, withRepeat, withSequence, withTiming,
} from 'react-native-reanimated';
import { getInitials } from '../../utils/initials';
import { RADIUS, SURFACE, TEXT } from '../../utils/tokens';
import { UI_FONT, UI_FONT_REGULAR } from '../../utils/type';
import type { Member } from './useChat';

const HEIGHT = 48;
const DISC = 30;
/** How much of a disc shows when another sits on top of it. */
const STEP = 20;
const MAX_DISCS = 3;

export default function TypingBubble({ people }: { people: Member[] }) {
  const on = people.length > 0;
  // Keep drawing the last ones while it closes.
  const last = useRef(people);
  if (on) last.current = people;
  const shown = last.current;

  const open = useSharedValue(0);
  useEffect(() => {
    open.value = withTiming(on ? 1 : 0, { duration: on ? 220 : 160, easing: Easing.out(Easing.cubic) });
  }, [on, open]);
  const room = useAnimatedStyle(() => ({ height: open.value * HEIGHT, opacity: open.value }));
  const grow = useAnimatedStyle(() => ({ transform: [{ scale: 0.8 + open.value * 0.2 }] }));

  const discs = shown.slice(0, MAX_DISCS);
  const names = shown.slice(0, 2).map(p => p.short).join(', ') + (shown.length > 2 ? ` +${shown.length - 2}` : '');

  return (
    <Animated.View style={[styles.room, room]} pointerEvents="none">
      <Animated.View style={[styles.row, grow]}>
        <View style={{ width: DISC + STEP * Math.max(0, discs.length - 1), height: DISC }}>
          {discs.map((p, i) => (
            <View key={p.id} style={[styles.disc, { left: i * STEP }]}>
              <Text allowFontScaling={false} style={styles.initials}>{getInitials(p.name) || '?'}</Text>
            </View>
          ))}
        </View>
        <View style={styles.bubble}>
          {on ? [0, 1, 2].map(i => <Dot key={i} i={i} />) : [0, 1, 2].map(i => <View key={i} style={styles.dot} />)}
        </View>
        <Text numberOfLines={1} style={styles.names}>{names}</Text>
      </Animated.View>
    </Animated.View>
  );
}

function Dot({ i }: { i: number }) {
  const up = useSharedValue(0);
  useEffect(() => {
    up.value = withDelay(i * 150, withRepeat(withSequence(
      withTiming(1, { duration: 300, easing: Easing.inOut(Easing.quad) }),
      withTiming(0, { duration: 300, easing: Easing.inOut(Easing.quad) }),
      withTiming(0, { duration: 400 }),
    ), -1));
  }, [i, up]);
  const style = useAnimatedStyle(() => ({
    opacity: 0.4 + up.value * 0.6,
    transform: [{ translateY: -4 * up.value }],
  }));
  return <Animated.View style={[styles.dot, style]} />;
}

const styles = StyleSheet.create({
  room: { overflow: 'hidden', justifyContent: 'flex-end' },
  row: { height: HEIGHT - 6, flexDirection: 'row', alignItems: 'center', gap: 8, transformOrigin: 'left bottom' },
  disc: {
    position: 'absolute', width: DISC, height: DISC, borderRadius: RADIUS.pill,
    backgroundColor: SURFACE.active, alignItems: 'center', justifyContent: 'center',
  },
  initials: { fontFamily: UI_FONT, fontSize: 11, color: TEXT.secondary },
  bubble: {
    height: 38, borderRadius: RADIUS.pill, paddingHorizontal: 15, backgroundColor: SURFACE.raised,
    flexDirection: 'row', alignItems: 'center', gap: 5,
  },
  dot: { width: 7, height: 7, borderRadius: RADIUS.pill, backgroundColor: TEXT.secondary },
  names: { flex: 1, fontFamily: UI_FONT_REGULAR, fontSize: 12, color: TEXT.tertiary },
});
