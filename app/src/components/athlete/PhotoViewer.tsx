/**
 * PhotoViewer — a chat photo, full screen.
 *
 * Opens with a fade and a small grow; pinch to zoom (1–4×), double-tap to zoom
 * in or back out, drag around while zoomed, and drag down to close — the
 * background fades as the photo follows the finger, and letting go far enough
 * (or fast enough) sends it away. All of it on the UI thread.
 *
 * A Modal is its own native window, so gesture-handler needs its own root
 * inside it.
 */
import React, { useEffect } from 'react';
import { Modal, StyleSheet, Dimensions, Image, View } from 'react-native';
import { Gesture, GestureDetector, GestureHandlerRootView } from 'react-native-gesture-handler';
import Animated, {
  runOnJS, useAnimatedStyle, useSharedValue, withSpring, withTiming, interpolate, Extrapolation,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import PressableScale from '../ui/PressableScale';

const { width: W, height: H } = Dimensions.get('window');
const MAX_ZOOM = 4;
const DISMISS_DISTANCE = 120;
const DISMISS_VELOCITY = 900;
const SPRING = { damping: 22, stiffness: 240, mass: 0.8 };

export interface ViewerPhoto { uri: string; w: number; h: number }

export default function PhotoViewer({ photo, onClose }: { photo: ViewerPhoto | null; onClose: () => void }) {
  return (
    <Modal visible={!!photo} transparent animationType="none" statusBarTranslucent onRequestClose={onClose}>
      {photo ? <Viewer photo={photo} onClose={onClose} /> : null}
    </Modal>
  );
}

function Viewer({ photo, onClose }: { photo: ViewerPhoto; onClose: () => void }) {
  const insets = useSafeAreaInsets();

  // Fit the photo inside the screen.
  const ratio = photo.w / Math.max(1, photo.h);
  const fitW = Math.min(W, H * ratio);
  const fitH = fitW / ratio;

  const open = useSharedValue(0);       // 0 → 1 on mount
  const scale = useSharedValue(1);
  const savedScale = useSharedValue(1);
  const tx = useSharedValue(0);
  const ty = useSharedValue(0);
  const savedTx = useSharedValue(0);
  const savedTy = useSharedValue(0);

  useEffect(() => { open.value = withTiming(1, { duration: 200 }); }, [open]);

  const close = () => {
    'worklet';
    open.value = withTiming(0, { duration: 180 }, done => { if (done) runOnJS(onClose)(); });
  };

  /** Keep a zoomed photo from being dragged off its own edges. */
  const clamp = (v: number, s: number, size: number, screen: number) => {
    'worklet';
    const max = Math.max(0, (size * s - screen) / 2);
    return Math.min(max, Math.max(-max, v));
  };

  const pinch = Gesture.Pinch()
    .onUpdate(e => { scale.value = Math.min(MAX_ZOOM * 1.2, Math.max(0.8, savedScale.value * e.scale)); })
    .onEnd(() => {
      const s = Math.min(MAX_ZOOM, Math.max(1, scale.value));
      scale.value = withSpring(s, SPRING);
      savedScale.value = s;
      if (s === 1) {
        tx.value = withSpring(0, SPRING); ty.value = withSpring(0, SPRING);
        savedTx.value = 0; savedTy.value = 0;
      }
    });

  const pan = Gesture.Pan()
    .averageTouches(true)
    .onUpdate(e => {
      if (savedScale.value > 1) {
        tx.value = savedTx.value + e.translationX;
        ty.value = savedTy.value + e.translationY;
      } else {
        // Not zoomed: the photo follows the finger, down (or up) to close.
        tx.value = e.translationX * 0.3;
        ty.value = e.translationY;
      }
    })
    .onEnd(e => {
      if (savedScale.value > 1) {
        const x = clamp(tx.value, savedScale.value, fitW, W);
        const y = clamp(ty.value, savedScale.value, fitH, H);
        tx.value = withSpring(x, SPRING); ty.value = withSpring(y, SPRING);
        savedTx.value = x; savedTy.value = y;
        return;
      }
      if (Math.abs(e.translationY) > DISMISS_DISTANCE || Math.abs(e.velocityY) > DISMISS_VELOCITY) {
        ty.value = withTiming(Math.sign(e.translationY || e.velocityY) * H, { duration: 200 });
        close();
      } else {
        tx.value = withSpring(0, SPRING); ty.value = withSpring(0, SPRING);
      }
    });

  const doubleTap = Gesture.Tap().numberOfTaps(2).onEnd(e => {
    if (savedScale.value > 1) {
      scale.value = withSpring(1, SPRING); savedScale.value = 1;
      tx.value = withSpring(0, SPRING); ty.value = withSpring(0, SPRING);
      savedTx.value = 0; savedTy.value = 0;
    } else {
      const s = 2.5;
      // Zoom towards where the finger tapped.
      const x = clamp((W / 2 - e.absoluteX) * (s - 1), s, fitW, W);
      const y = clamp((H / 2 - e.absoluteY) * (s - 1), s, fitH, H);
      scale.value = withSpring(s, SPRING); savedScale.value = s;
      tx.value = withSpring(x, SPRING); ty.value = withSpring(y, SPRING);
      savedTx.value = x; savedTy.value = y;
    }
  });

  const gesture = Gesture.Simultaneous(pinch, pan, doubleTap);

  const backdrop = useAnimatedStyle(() => {
    const drag = savedScale.value > 1 ? 0 : Math.abs(ty.value);
    return { opacity: open.value * interpolate(drag, [0, H * 0.4], [1, 0.2], Extrapolation.CLAMP) };
  });

  const image = useAnimatedStyle(() => ({
    opacity: open.value,
    transform: [
      { translateX: tx.value },
      { translateY: ty.value },
      { scale: scale.value * interpolate(open.value, [0, 1], [0.94, 1]) },
    ],
  }));

  const chrome = useAnimatedStyle(() => ({
    opacity: open.value * interpolate(Math.abs(ty.value), [0, 80], [1, 0], Extrapolation.CLAMP),
  }));

  return (
    <GestureHandlerRootView style={StyleSheet.absoluteFill}>
      <Animated.View style={[StyleSheet.absoluteFill, styles.backdrop, backdrop]} />
      <GestureDetector gesture={gesture}>
        <View style={styles.stage}>
          <Animated.View style={[{ width: fitW, height: fitH }, image]}>
            <Image source={{ uri: photo.uri }} style={StyleSheet.absoluteFill} resizeMode="contain" />
          </Animated.View>
        </View>
      </GestureDetector>
      <Animated.View style={[styles.closeWrap, { top: insets.top + 8 }, chrome]}>
        <PressableScale style={styles.close} scaleTo={0.9} onPress={() => close()}>
          <Ionicons name="close" size={22} color="#FFFFFF" />
        </PressableScale>
      </Animated.View>
    </GestureHandlerRootView>
  );
}

const styles = StyleSheet.create({
  backdrop: { backgroundColor: '#000000' },
  stage: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  closeWrap: { position: 'absolute', right: 16 },
  close: {
    width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center',
    backgroundColor: 'rgba(255,255,255,0.16)',
  },
});
