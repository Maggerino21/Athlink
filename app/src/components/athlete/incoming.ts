/**
 * What a chat message arriving while the app is open feels like: a small tap,
 * and a soft pop when the phone's sound is on. The ringer switch silences the
 * pop, and it plays over the player's music rather than stopping it.
 *
 * App Store versions before 1.3.0 have no `expo-audio`, so it is never imported
 * at the top of a file: ask for the native module first, then require it. Those
 * versions get the tap alone.
 */
import { requireOptionalNativeModule } from 'expo';
import type { AudioPlayer } from 'expo-audio';
import haptics from '../../utils/haptics';

const canPlay = !!requireOptionalNativeModule('ExpoAudio');
/** A burst of messages is one tap, not a rattle. */
const GAP_MS = 700;

let last = 0;
let player: AudioPlayer | null = null;

async function pop() {
  const audio = require('expo-audio') as typeof import('expo-audio');
  // Each time: watching a video in the chat changes it.
  await audio.setAudioModeAsync({ playsInSilentMode: false, interruptionMode: 'mixWithOthers' });
  if (!player) player = audio.createAudioPlayer(require('../../../assets/message.wav'));
  else await player.seekTo(0);
  player.play();
}

export function feelIncoming() {
  const now = Date.now();
  if (now - last < GAP_MS) return;
  last = now;
  haptics.soft();
  if (canPlay) pop().catch(() => { /* decorative, like haptics */ });
}
