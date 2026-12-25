/**
 * VideoViewer — a chat video, full screen, with Apple's own controls. Starts by
 * itself; the × or a drag down closes it, like PhotoViewer.
 *
 * Imports expo-video, so it is only ever required behind `canVideo` (chatVideo).
 */
import React, { useEffect } from 'react';
import { Modal, StyleSheet, View, Dimensions } from 'react-native';
import { Gesture, GestureDetector, GestureHandlerRootView } from 'react-native-gesture-handler';
import Animated, { Extrapolation, interpolate, runOnJS, useAnimatedStyle, useSharedValue, withSpring, withTiming } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useVideoPlayer, VideoView } from 'expo-video';
import PressableScale from '../ui/PressableScale';

const H = Dimensions.get('window').height;
const BAR = 52;

export default function VideoViewer({ uri, onClose }: { uri: string | null; onClose: () => void }) {
  return (
    <Modal visible={!!uri} transparent animationType="none" statusBarTranslucent onRequestClose={onClose}>
      {uri ? <Viewer uri={uri} onClose={onClose} /> : null}
    </Modal>
  );
}

function Viewer({ uri, onClose }: { uri: string; onClose: () => void }) {
  const insets = useSafeAreaInsets();
  // Watched again, it comes from the phone rather than being downloaded twice.
  const player = useVideoPlayer({ uri, useCaching: uri.startsWith('http') }, p => { p.play(); });

  const open = useSharedValue(0);
  const ty = useSharedValue(0);
  useEffect(() => { open.value = withTiming(1, { duration: 200 }); }, [open]);

  const close = () => {
    'worklet';
    open.value = withTiming(0, { duration: 180 }, done => { if (done) runOnJS(onClose)(); });
  };

  // Down only, and not sideways: that is the scrubber's.
  const drag = Gesture.Pan().activeOffsetY(24).failOffsetX([-20, 20])
    .onUpdate(e => { ty.value = Math.max(0, e.translationY); })
    .onEnd(e => {
      if (e.translationY > 120 || e.velocityY > 900) {
        ty.value = withTiming(H, { duration: 200 });
        close();
      } else ty.value = withSpring(0, { damping: 22, stiffness: 240, mass: 0.8 });
    });

  const ground = useAnimatedStyle(() => ({
    opacity: open.value * interpolate(ty.value, [0, H * 0.4], [1, 0.2], Extrapolation.CLAMP),
  }));
  const stage = useAnimatedStyle(() => ({ opacity: open.value, transform: [{ translateY: ty.value }] }));

  return (
    <GestureHandlerRootView style={StyleSheet.absoluteFill}>
      <Animated.View style={[StyleSheet.absoluteFill, styles.ground, ground]} />
      <GestureDetector gesture={drag}>
        <Animated.View style={[styles.stage, { paddingTop: insets.top, paddingBottom: insets.bottom }, stage]}>
          {/* Its own strip, so the × never sits on the player's volume button. */}
          <View style={styles.bar}>
            <PressableScale style={styles.close} scaleTo={0.9} onPress={() => close()}>
              <Ionicons name="close" size={22} color="#FFFFFF" />
            </PressableScale>
          </View>
          <VideoView player={player} style={styles.video} contentFit="contain" nativeControls />
        </Animated.View>
      </GestureDetector>
    </GestureHandlerRootView>
  );
}

const styles = StyleSheet.create({
  ground: { backgroundColor: '#000000' },
  stage: { flex: 1 },
  bar: { height: BAR, paddingHorizontal: 16, alignItems: 'flex-end', justifyContent: 'center' },
  close: {
    width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center',
    backgroundColor: 'rgba(255,255,255,0.16)',
  },
  video: { flex: 1 },
});
