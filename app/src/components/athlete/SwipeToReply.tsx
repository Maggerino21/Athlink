/**
 * SwipeToReply — pull a chat message to the right to answer it.
 *
 * The bubble follows the finger with growing resistance, an arrow appears in
 * the space it leaves, and a tick says when letting go will reply. Runs on the
 * UI thread. Only a clearly sideways pull starts it, so the thread still scrolls.
 */
import React, { useMemo } from 'react';
import { StyleSheet } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, { interpolate, runOnJS, useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';
import { Ionicons } from '@expo/vector-icons';
import haptics from '../../utils/haptics';
import { RADIUS, SURFACE, TEXT } from '../../utils/tokens';

/** How far the bubble must travel before letting go replies. */
const TRIGGER = 48;
const MAX = 76;
const ICON = 32;

export default function SwipeToReply({ enabled, onReply, children }: {
  enabled: boolean; onReply: () => void; children: React.ReactNode;
}) {
  const x = useSharedValue(0);
  const armed = useSharedValue(false);

  const pan = useMemo(() => Gesture.Pan()
    .enabled(enabled)
    .activeOffsetX(14)
    .failOffsetX(-8)
    .failOffsetY([-10, 10])
    .onUpdate(e => {
      const pull = Math.max(0, e.translationX - 14);
      x.value = MAX * (1 - Math.exp(-pull / MAX));
      const now = x.value >= TRIGGER;
      if (now !== armed.value) {
        armed.value = now;
        if (now) runOnJS(haptics.rigid)();
      }
    })
    .onEnd(() => { if (armed.value) runOnJS(onReply)(); })
    .onFinalize(() => {
      armed.value = false;
      x.value = withSpring(0, { damping: 22, stiffness: 260, mass: 0.7 });
    }), [enabled, onReply, x, armed]);

  const row = useAnimatedStyle(() => ({ transform: [{ translateX: x.value }] }));
  const icon = useAnimatedStyle(() => ({
    opacity: interpolate(x.value, [8, TRIGGER], [0, 1], 'clamp'),
    transform: [{ scale: interpolate(x.value, [8, TRIGGER], [0.5, 1], 'clamp') }],
  }));

  return (
    <GestureDetector gesture={pan}>
      <Animated.View collapsable={false}>
        <Animated.View pointerEvents="none" style={[styles.icon, icon]}>
          <Ionicons name="arrow-undo" size={16} color={TEXT.primary} />
        </Animated.View>
        <Animated.View style={row}>{children}</Animated.View>
      </Animated.View>
    </GestureDetector>
  );
}

const styles = StyleSheet.create({
  icon: {
    position: 'absolute', left: 4, top: '50%', marginTop: -ICON / 2, width: ICON, height: ICON,
    borderRadius: RADIUS.pill, backgroundColor: SURFACE.active, alignItems: 'center', justifyContent: 'center',
  },
});
