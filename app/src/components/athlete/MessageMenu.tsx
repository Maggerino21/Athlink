/**
 * MessageMenu — what holding a chat message opens: a row of emoji above it and
 * what you can do with it below, the way Messages and WhatsApp lay it out.
 *
 * The bubble is drawn again on top of the dimmed chat, exactly where it was
 * held, and only moves if the emoji or the menu would fall off the screen.
 * Everything runs off one shared value, so closing is the opening in reverse.
 */
import React, { useEffect } from 'react';
import { Modal, Text, StyleSheet, useWindowDimensions } from 'react-native';
import { Gesture, GestureDetector, GestureHandlerRootView } from 'react-native-gesture-handler';
import Animated, { Easing, interpolate, runOnJS, useAnimatedStyle, useSharedValue, withSpring, withTiming } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import PressableScale from '../ui/PressableScale';
import { CHAT_REACTIONS, type ChatReaction } from './useChat';
import { LINE, RADIUS, SURFACE, TEXT } from '../../utils/tokens';
import { UI_FONT } from '../../utils/type';

/** The same red the form errors use. */
const DESTRUCTIVE = '#E5484D';

const PICKER_H = 52;
const ITEM_H = 48;
const GAP = 8;

export interface MenuAction { label: string; run: () => void; destructive?: boolean }

export interface MenuTarget {
  id: string;
  mine: boolean;
  /** Where the held bubble's row is on screen. */
  y: number; height: number;
  /** The bubble itself, drawn again above the dimmed chat. */
  bubble: React.ReactNode;
  chosen: ChatReaction | null;
  actions: MenuAction[];
}

export default function MessageMenu({ target, inset, onReact, onClose }: {
  target: MenuTarget | null;
  /** How far in the bubbles start, so the menu lines up with them. */
  inset: { left: number; right: number };
  onReact: (id: string, emoji: ChatReaction) => void;
  onClose: () => void;
}) {
  return (
    <Modal visible={!!target} transparent animationType="none" statusBarTranslucent onRequestClose={onClose}>
      {target ? <Menu target={target} inset={inset} onReact={onReact} onClose={onClose} /> : null}
    </Modal>
  );
}

function Menu({ target, inset, onReact, onClose }: {
  target: MenuTarget; inset: { left: number; right: number };
  onReact: (id: string, emoji: ChatReaction) => void; onClose: () => void;
}) {
  const insets = useSafeAreaInsets();
  const { height: H } = useWindowDimensions();
  const { mine, chosen, actions } = target;

  const menuH = actions.length * ITEM_H;
  const top = insets.top + GAP + PICKER_H + GAP;
  const bottom = H - insets.bottom - GAP - menuH - GAP;
  // A very long message is cut rather than pushing the menu off the screen.
  const bubbleH = Math.min(target.height, bottom - top);
  const y = Math.max(top, Math.min(target.y, bottom - bubbleH));

  const open = useSharedValue(0);
  useEffect(() => { open.value = withSpring(1, { damping: 20, stiffness: 260, mass: 0.7 }); }, [open]);

  const close = (then?: () => void) => {
    const done = () => { onClose(); then?.(); };
    open.value = withTiming(0, { duration: 140, easing: Easing.out(Easing.quad) }, finished => {
      if (finished) runOnJS(done)();
    });
  };

  const dim = useAnimatedStyle(() => ({ opacity: Math.min(1, open.value) }));
  const lift = useAnimatedStyle(() => ({ transform: [{ translateY: (target.y - y) * (1 - open.value) }] }));
  const pop = useAnimatedStyle(() => ({
    opacity: Math.min(1, open.value * 1.6),
    transform: [
      { translateY: (target.y - y) * (1 - open.value) },
      { scale: interpolate(open.value, [0, 1], [0.6, 1]) },
    ],
  }));

  const side = mine ? { right: inset.right } : { left: inset.left };
  const backdropTap = Gesture.Tap().onEnd(() => { runOnJS(close)(); });

  return (
    <GestureHandlerRootView style={StyleSheet.absoluteFill}>
      <GestureDetector gesture={backdropTap}>
        <Animated.View style={[StyleSheet.absoluteFill, styles.dim, dim]} />
      </GestureDetector>

      <Animated.View pointerEvents="none" style={[styles.bubble, { top: y, height: bubbleH }, lift]}>
        {target.bubble}
      </Animated.View>

      <Animated.View
        style={[styles.picker, side, { top: y - GAP - PICKER_H, transformOrigin: mine ? 'bottom right' : 'bottom left' }, pop]}
      >
        {CHAT_REACTIONS.map(e => (
          <PressableScale
            key={e}
            style={[styles.emoji, chosen === e && styles.emojiMine]}
            scaleTo={0.8}
            dim={false}
            onPress={() => { onReact(target.id, e); close(); }}
          >
            <Text allowFontScaling={false} style={styles.emojiText}>{e}</Text>
          </PressableScale>
        ))}
      </Animated.View>

      {actions.length ? (
        <Animated.View
          style={[styles.menu, side, { top: y + bubbleH + GAP, transformOrigin: mine ? 'top right' : 'top left' }, pop]}
        >
          {actions.map((a, i) => (
            <PressableScale key={a.label} style={[styles.item, i > 0 && styles.itemLine]} scaleTo={0.98} onPress={() => close(a.run)}>
              <Text allowFontScaling={false} numberOfLines={1} style={[styles.itemText, a.destructive && styles.itemDestructive]}>{a.label}</Text>
            </PressableScale>
          ))}
        </Animated.View>
      ) : null}
    </GestureHandlerRootView>
  );
}

const styles = StyleSheet.create({
  dim: { backgroundColor: 'rgba(0,0,0,0.72)' },
  bubble: { position: 'absolute', left: 0, right: 0, overflow: 'hidden' },
  picker: {
    position: 'absolute', height: PICKER_H, flexDirection: 'row', alignItems: 'center', gap: 2,
    paddingHorizontal: 6, borderRadius: RADIUS.pill, backgroundColor: SURFACE.active,
  },
  emoji: { width: 42, height: 42, borderRadius: RADIUS.pill, alignItems: 'center', justifyContent: 'center' },
  emojiMine: { backgroundColor: TEXT.faint },
  emojiText: { fontSize: 26 },
  menu: { position: 'absolute', width: 230, borderRadius: RADIUS.md, overflow: 'hidden', backgroundColor: SURFACE.active },
  item: { height: ITEM_H, paddingHorizontal: 16, justifyContent: 'center' },
  itemLine: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: LINE.hard },
  itemText: { fontFamily: UI_FONT, fontSize: 16, color: TEXT.primary },
  itemDestructive: { color: DESTRUCTIVE },
});
