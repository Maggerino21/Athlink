/**
 * ChatSection — the team chat. One chat per team; everyone who joins is in it.
 *
 * Data and delivery live in `useChat` (owned by HomeScreen so the live channel
 * and the tab badge survive tab switches). This file is only the thread and
 * the composer.
 *
 * - An inverted FlatList: newest at the bottom, older pages load as you scroll
 *   up, and the list opens at the latest message with no scroll jump.
 * - Bubbles group: consecutive messages from one person within five minutes
 *   share one name label (above) and one time (below). A day label sits
 *   wherever the day changes.
 * - Yours are the near-white fill on the right; everyone else's are the raised
 *   card grey on the left, with the sender's initials in a disc beside the last
 *   bubble of a group. No colour per person — the name says who.
 * - Long-press a bubble: Copy; Report and Block on someone else's; Remove on
 *   your own (anyone's for the team admin).
 * - The composer rides the keyboard on the UI thread
 *   (react-native-keyboard-controller), sitting above the tab bar when the
 *   keyboard is down.
 */
import React, { useCallback, useState } from 'react';
import { View, Text, StyleSheet, FlatList, TextInput, ActionSheetIOS, Alert, ActivityIndicator, Linking } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import Animated, { FadeIn, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { useReanimatedKeyboardAnimation } from 'react-native-keyboard-controller';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { Ionicons } from '@expo/vector-icons';
import * as Clipboard from 'expo-clipboard';
import PressableScale from '../../ui/PressableScale';
import Reveal from '../../ui/Reveal';
import haptics from '../../../utils/haptics';
import { time as clock, weekdayDayMonth } from '../../../utils/format';
import type { Chat, ChatMessage } from '../useChat';
import { usePhotoUrl } from '../chatImages';
import PhotoViewer, { type ViewerPhoto } from '../PhotoViewer';
import { getInitials } from '../../../utils/initials';
import { SURFACE, TEXT, RADIUS } from '../../../utils/tokens';
import { DISPLAY_FONT, UI_FONT, UI_FONT_REGULAR } from '../../../utils/type';

const TAB_BAR = 49;
/** Messages closer than this from one sender share a label and a time. */
const GROUP_MS = 5 * 60 * 1000;
/** A photo tile's width in the thread; its height follows the photo, within limits. */
const PHOTO_W = 232;
const PHOTO_MIN_H = 140;
const PHOTO_MAX_H = 310;
/** The sender's disc, and the column it takes left of everyone else's bubbles. */
const AVATAR = 30;
const GUTTER = AVATAR + 8;

export default function ChatSection({ chat }: { chat: Chat }) {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const [text, setText] = useState('');
  const { height } = useReanimatedKeyboardAnimation();
  const [viewing, setViewing] = useState<ViewerPhoto | null>(null);

  /** Pick from the camera roll, or take one. One tap more than WhatsApp's, no settings. */
  const addPhoto = useCallback(() => {
    haptics.selection();
    const options = [t('chat.choosePhoto'), t('chat.takePhoto'), t('common.cancel')];
    ActionSheetIOS.showActionSheetWithOptions({ options, cancelButtonIndex: 2 }, async i => {
      if (i !== 0 && i !== 1) return;
      const pickerOpts: ImagePicker.ImagePickerOptions = { mediaTypes: ['images'], quality: 1, exif: false };
      let res: ImagePicker.ImagePickerResult;
      if (i === 1) {
        const perm = await ImagePicker.requestCameraPermissionsAsync();
        if (!perm.granted) {
          Alert.alert(t('chat.cameraOffTitle'), t('chat.cameraOffBody'), [
            { text: t('common.cancel'), style: 'cancel' },
            { text: t('chat.openSettings'), onPress: () => Linking.openSettings() },
          ]);
          return;
        }
        res = await ImagePicker.launchCameraAsync(pickerOpts);
      } else {
        res = await ImagePicker.launchImageLibraryAsync(pickerOpts);
      }
      const a = res.canceled ? null : res.assets?.[0];
      if (a) chat.sendPhoto(a.uri, a.width, a.height);
    });
  }, [chat, t]);

  // Above the tab bar when the keyboard is down; on the keyboard when it is up.
  const rest = insets.bottom + TAB_BAR + 8;
  const lift = useAnimatedStyle(() => ({ paddingBottom: Math.max(rest, -height.value + 8) }));

  const send = () => {
    if (!text.trim()) return;
    haptics.selection();
    chat.send(text);
    setText('');
  };

  const onLongPress = useCallback((m: ChatMessage) => {
    if (m.deleted || m.status !== 'sent') return;
    haptics.medium();
    const mine = m.senderId === chat.me;
    const first = chat.members.get(m.senderId)?.short ?? '—';

    const report = async () => {
      const err = await chat.report(m.id);
      if (err) Alert.alert(t('chat.failed'), err);
      else Alert.alert(t('chat.reportedTitle'), t('chat.reportedBody'));
    };
    const block = () => Alert.alert(t('chat.blockTitle', { name: first }), t('chat.blockBody'), [
      { text: t('common.cancel'), style: 'cancel' },
      {
        text: t('chat.block'), style: 'destructive',
        onPress: async () => {
          const err = await chat.setBlocked(m.senderId, true);
          if (err) Alert.alert(t('chat.failed'), err);
        },
      },
    ]);
    const remove = async () => {
      const err = await chat.remove(m.id);
      if (err) Alert.alert(t('chat.failed'), err);
    };

    // A photo has nothing to copy. Your own can be removed; anyone else's can
    // be reported, and its sender blocked.
    const actions: { label: string; run: () => void }[] = [
      ...(m.body ? [{ label: t('chat.copy'), run: () => { Clipboard.setStringAsync(m.body!); } }] : []),
      ...(!mine ? [
        { label: t('chat.report'), run: report },
        { label: t('chat.blockName', { name: first }), run: block },
      ] : []),
      ...(mine || chat.canModerate ? [{ label: t('chat.remove'), run: remove }] : []),
    ];
    ActionSheetIOS.showActionSheetWithOptions(
      {
        options: [...actions.map(x => x.label), t('common.cancel')],
        cancelButtonIndex: actions.length,
        destructiveButtonIndex: mine || chat.canModerate ? actions.length - 1 : undefined,
      },
      i => actions[i]?.run(),
    );
  }, [chat, t]);

  const msgs = chat.messages;

  return (
    <Animated.View style={[styles.root, lift]}>
      <View style={styles.header}>
        <Text style={styles.headerTitle}>{t('chat.title')}</Text>
        <PressableScale
          style={styles.mute}
          scaleTo={0.9}
          onPress={() => {
            const next = !chat.muted;
            chat.setMuted(next);
            Alert.alert(next ? t('chat.mutedTitle') : t('chat.unmutedTitle'), next ? t('chat.mutedBody') : undefined);
          }}
        >
          <Ionicons name={chat.muted ? 'notifications-off-outline' : 'notifications-outline'} size={20} color={TEXT.secondary} />
        </PressableScale>
      </View>

      <Reveal ready={chat.loaded}>
        <FlatList
          inverted
          data={msgs}
          keyExtractor={m => m.clientId}
          keyboardDismissMode="interactive"
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
          contentContainerStyle={styles.list}
          onEndReached={() => chat.loadOlder()}
          onEndReachedThreshold={0.5}
          ListEmptyComponent={<Text style={styles.empty}>{t('chat.empty')}</Text>}
          renderItem={({ item, index }) => {
            const newer = msgs[index - 1];
            const older = msgs[index + 1];
            const mine = item.senderId === chat.me;
            const newDay = !older || !sameDay(older.createdAt, item.createdAt);
            const startsGroup = newDay || !older || older.senderId !== item.senderId || gap(older, item) > GROUP_MS;
            const endsGroup = !newer || newer.senderId !== item.senderId || gap(item, newer) > GROUP_MS
              || !sameDay(item.createdAt, newer.createdAt);
            return (
              <Bubble
                m={item}
                mine={mine}
                name={!mine && startsGroup ? chat.members.get(item.senderId)?.short ?? '—' : null}
                initials={!mine && endsGroup ? getInitials(chat.members.get(item.senderId)?.name ?? '') || '?' : null}
                showTime={endsGroup}
                day={newDay ? dayLabel(item.createdAt, t) : null}
                t={t}
                onLongPress={onLongPress}
                onRetry={chat.retry}
                onOpenPhoto={setViewing}
              />
            );
          }}
        />
      </Reveal>

      <View style={styles.composer}>
        <PressableScale style={styles.photoBtn} scaleTo={0.9} haptic="none" onPress={addPhoto}>
          <Ionicons name="image-outline" size={21} color={TEXT.secondary} />
        </PressableScale>
        <TextInput
          value={text}
          onChangeText={setText}
          placeholder={t('chat.placeholder')}
          placeholderTextColor={TEXT.faint}
          style={styles.input}
          multiline
          maxLength={2000}
        />
        <PressableScale
          style={[styles.send, !text.trim() && styles.sendOff]}
          scaleTo={0.9}
          haptic="none"
          onPress={send}
        >
          <Ionicons name="arrow-up" size={20} color={SURFACE.base} />
        </PressableScale>
      </View>

      <PhotoViewer photo={viewing} onClose={() => setViewing(null)} />
    </Animated.View>
  );
}

function Bubble({ m, mine, name, initials, showTime, day, t, onLongPress, onRetry, onOpenPhoto }: {
  m: ChatMessage; mine: boolean; name: string | null;
  /** Set on the last message of someone else's group: that is where the disc sits. */
  initials: string | null; showTime: boolean; day: string | null;
  t: TFunction; onLongPress: (m: ChatMessage) => void; onRetry: (clientId: string) => void;
  onOpenPhoto: (p: ViewerPhoto) => void;
}) {
  const hasText = !!m.body || m.deleted;
  const avatar = initials ? (
    <View style={styles.avatar}>
      <Text allowFontScaling={false} style={styles.avatarText}>{initials}</Text>
    </View>
  ) : null;
  return (
    <Animated.View entering={m.status === 'sending' ? FadeIn.duration(160) : undefined}>
      {day ? <Text style={styles.day}>{day}</Text> : null}
      {name ? <Text style={styles.name}>{name}</Text> : null}
      {m.image && !m.deleted ? (
        <View style={[styles.row, mine ? styles.rowMine : styles.rowTheirs]}>
          {hasText ? null : avatar}
          <PhotoTile
            m={m}
            onLongPress={() => onLongPress(m)}
            onRetry={() => onRetry(m.clientId)}
            onOpen={onOpenPhoto}
          />
        </View>
      ) : null}
      {hasText ? (
      <View style={[styles.row, mine ? styles.rowMine : styles.rowTheirs]}>
        {avatar}
        <PressableScale
          style={[styles.bubble, mine ? styles.bubbleMine : styles.bubbleTheirs, m.deleted && styles.bubbleGone]}
          scaleTo={0.98}
          haptic="none"
          onLongPress={() => onLongPress(m)}
          onPress={m.status === 'failed' ? () => onRetry(m.clientId) : undefined}
        >
          <Text style={[styles.body, mine && styles.bodyMine, m.deleted && styles.bodyGone]}>
            {m.deleted ? t('chat.removed') : m.body}
          </Text>
        </PressableScale>
      </View>
      ) : null}
      {m.status === 'failed' ? (
        <Text style={[styles.meta, styles.metaMine]}>{t('chat.notSent')}</Text>
      ) : showTime ? (
        <Text style={[styles.meta, mine && styles.metaMine]}>
          {m.status === 'sending' ? t('chat.sending') : clock(m.createdAt)}
        </Text>
      ) : null}
    </Animated.View>
  );
}

/** A photo in the thread: the phone's own file while it uploads, then the stored copy. */
function PhotoTile({ m, onLongPress, onRetry, onOpen }: {
  m: ChatMessage; onLongPress: () => void; onRetry: () => void; onOpen: (p: ViewerPhoto) => void;
}) {
  const img = m.image!;
  const remote = usePhotoUrl(img.localUri ? null : img.path);
  const uri = img.localUri ?? remote;
  const h = Math.round(Math.min(PHOTO_MAX_H, Math.max(PHOTO_MIN_H, PHOTO_W * (img.h / Math.max(1, img.w)))));
  // Fade the photo in once it has decoded, rather than popping in.
  const shown = useSharedValue(img.localUri ? 1 : 0);
  const fade = useAnimatedStyle(() => ({ opacity: shown.value }));
  return (
    <PressableScale
      style={[styles.photo, { width: PHOTO_W, height: h }]}
      scaleTo={0.97}
      haptic="none"
      onLongPress={onLongPress}
      onPress={m.status === 'failed' ? onRetry : uri ? () => onOpen({ uri, w: img.w, h: img.h }) : undefined}
    >
      {uri ? (
        <Animated.Image
          source={{ uri }}
          style={[StyleSheet.absoluteFill, fade]}
          resizeMode="cover"
          onLoad={() => { shown.value = withTiming(1, { duration: 180 }); }}
        />
      ) : null}
      {m.status === 'sending' ? (
        <View style={styles.photoBusy}><ActivityIndicator color={TEXT.primary} /></View>
      ) : m.status === 'failed' ? (
        <View style={styles.photoBusy}><Ionicons name="refresh" size={26} color={TEXT.primary} /></View>
      ) : null}
    </PressableScale>
  );
}

function gap(a: ChatMessage, b: ChatMessage): number {
  return Math.abs(new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
}

function sameDay(a: string, b: string): boolean {
  const x = new Date(a), y = new Date(b);
  return x.getFullYear() === y.getFullYear() && x.getMonth() === y.getMonth() && x.getDate() === y.getDate();
}

function dayLabel(iso: string, t: TFunction): string {
  const now = new Date().toISOString();
  if (sameDay(iso, now)) return t('common.today');
  const y = new Date(); y.setDate(y.getDate() - 1);
  if (sameDay(iso, y.toISOString())) return t('common.yesterday');
  return weekdayDayMonth(iso);
}

const styles = StyleSheet.create({
  root: { flex: 1, paddingTop: 4 },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', height: 44, paddingLeft: 20, paddingRight: 12 },
  headerTitle: { fontFamily: DISPLAY_FONT, fontSize: 24, color: TEXT.primary, letterSpacing: -0.6 },
  mute: { width: 40, height: 40, borderRadius: RADIUS.pill, alignItems: 'center', justifyContent: 'center' },

  list: { paddingHorizontal: 10, paddingVertical: 8 },
  empty: {
    fontFamily: UI_FONT_REGULAR, fontSize: 15, color: TEXT.tertiary, textAlign: 'center', paddingVertical: 40,
    // The list is inverted, so its empty view is too.
    transform: [{ scaleY: -1 }],
  },

  day: { fontFamily: UI_FONT, fontSize: 12, color: TEXT.tertiary, textAlign: 'center', marginTop: 18, marginBottom: 8 },
  name: { fontFamily: UI_FONT, fontSize: 12, color: TEXT.tertiary, marginLeft: GUTTER + 14, marginTop: 10, marginBottom: 3 },
  row: { flexDirection: 'row', justifyContent: 'flex-start', marginVertical: 1.5 },
  rowMine: { justifyContent: 'flex-end' },
  rowTheirs: { paddingLeft: GUTTER },
  // In the gutter, level with the bottom of the bubble.
  avatar: {
    position: 'absolute', left: 0, bottom: 0,
    width: AVATAR, height: AVATAR, borderRadius: RADIUS.pill,
    backgroundColor: SURFACE.active, alignItems: 'center', justifyContent: 'center',
  },
  avatarText: { fontFamily: UI_FONT, fontSize: 11, color: TEXT.secondary },
  bubble: { maxWidth: '78%', borderRadius: 20, paddingHorizontal: 14, paddingVertical: 9 },
  bubbleMine: { backgroundColor: TEXT.primary },
  // Wider in its narrower row, so it ends where it did before the discs.
  bubbleTheirs: { backgroundColor: SURFACE.raised, maxWidth: '87%' },
  bubbleGone: { backgroundColor: SURFACE.recessed },
  body: { fontFamily: UI_FONT_REGULAR, fontSize: 16, lineHeight: 21, color: TEXT.primary },
  bodyMine: { color: SURFACE.base },
  bodyGone: { color: TEXT.tertiary, fontStyle: 'italic' },
  meta: { fontFamily: UI_FONT_REGULAR, fontSize: 11, color: TEXT.faint, marginLeft: GUTTER + 14, marginTop: 2, marginBottom: 4 },
  metaMine: { textAlign: 'right', marginRight: 6 },

  photo: { borderRadius: 18, overflow: 'hidden', backgroundColor: SURFACE.raised },
  photoBusy: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(0,0,0,0.35)' },

  composer: { flexDirection: 'row', alignItems: 'flex-end', gap: 8, paddingHorizontal: 10, paddingTop: 6 },
  input: {
    flex: 1, minHeight: 42, maxHeight: 120, borderRadius: 21, backgroundColor: SURFACE.raised,
    paddingHorizontal: 16, paddingTop: 11, paddingBottom: 11,
    fontFamily: UI_FONT_REGULAR, fontSize: 16, color: TEXT.primary,
  },
  photoBtn: { width: 42, height: 42, borderRadius: 21, backgroundColor: SURFACE.raised, alignItems: 'center', justifyContent: 'center' },
  send: { width: 42, height: 42, borderRadius: 21, backgroundColor: TEXT.primary, alignItems: 'center', justifyContent: 'center' },
  sendOff: { backgroundColor: SURFACE.active },
});
