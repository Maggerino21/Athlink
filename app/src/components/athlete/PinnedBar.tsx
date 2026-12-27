/**
 * PinnedBar — what the team admin has pinned, over the thread.
 *
 * One line for the newest pin. Tap it and it opens downwards into all of them in
 * full, so the bus time is readable without looking for the message. "Show in
 * chat" is there when the message is among those loaded; admins can unpin.
 */
import React, { useEffect, useState } from 'react';
import { ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import Animated, { FadeIn, FadeInUp, FadeOut, FadeOutUp, LinearTransition } from 'react-native-reanimated';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { runOnJS } from 'react-native-reanimated';
import { Ionicons } from '@expo/vector-icons';
import { useTranslation } from 'react-i18next';
import PressableScale from '../ui/PressableScale';
import { usePhotoUrl } from './chatImages';
import { announcementParts, type ChatMessage } from './useChat';
import { SURFACE, TEXT, RADIUS, LINE } from '../../utils/tokens';
import { UI_FONT, UI_FONT_REGULAR } from '../../utils/type';

const BAR_H = 48;

export default function PinnedBar({ pins, nameOf, canUnpin, canShow, onShow, onUnpin, onOpen }: {
  pins: ChatMessage[];
  nameOf: (m: ChatMessage) => string;
  canUnpin: boolean;
  /** Is this message in the thread as loaded? */
  canShow: (id: string) => boolean;
  onShow: (id: string) => void;
  onUnpin: (id: string) => void;
  /** Opened: the keyboard is in the way. */
  onOpen: () => void;
}) {
  const { t } = useTranslation();
  const { height } = useWindowDimensions();
  const [open, setOpen] = useState(false);
  const none = pins.length === 0;
  useEffect(() => { if (none) setOpen(false); }, [none]);
  if (none) return null;

  const first = pins[0];
  const line = first.announcement
    ? announcementParts(first.body).title
    : `${nameOf(first)}: ${first.body ?? t(first.video ? 'chat.video' : 'chat.photo')}`;
  const shut = Gesture.Tap().onEnd(() => { runOnJS(setOpen)(false); });

  return (
    <>
      <Animated.View entering={FadeIn.duration(180)} exiting={FadeOut.duration(140)} style={styles.wrap}>
        <PressableScale
          style={styles.bar}
          scaleTo={0.985}
          dim={false}
          onPress={() => { if (!open) onOpen(); setOpen(!open); }}
        >
          <Ionicons name={first.announcement ? 'megaphone' : 'pin'} size={16} color={TEXT.secondary} />
          <Text style={styles.line} numberOfLines={1}>{open ? t('chat.pinned') : line.replace(/\s+/g, ' ')}</Text>
          {pins.length > 1 && !open ? <Text style={styles.more}>+{pins.length - 1}</Text> : null}
          <Ionicons name={open ? 'chevron-up' : 'chevron-down'} size={16} color={TEXT.tertiary} />
        </PressableScale>
      </Animated.View>

      {open ? (
        <View style={styles.over} pointerEvents="box-none">
          <GestureDetector gesture={shut}>
            <Animated.View entering={FadeIn.duration(180)} exiting={FadeOut.duration(140)} style={styles.dim} />
          </GestureDetector>
          <Animated.View
            entering={FadeInUp.duration(200)} exiting={FadeOutUp.duration(140)} layout={LinearTransition.duration(200)}
            style={[styles.panel, { maxHeight: height * 0.5 }]}
          >
            <ScrollView showsVerticalScrollIndicator={false}>
              {pins.map((m, i) => (
                <Pin
                  key={m.id}
                  m={m}
                  name={nameOf(m)}
                  ruled={i > 0}
                  onShow={canShow(m.id) ? () => { setOpen(false); onShow(m.id); } : undefined}
                  onUnpin={canUnpin ? () => onUnpin(m.id) : undefined}
                />
              ))}
            </ScrollView>
          </Animated.View>
        </View>
      ) : null}
    </>
  );
}

function Pin({ m, name, ruled, onShow, onUnpin }: {
  m: ChatMessage; name: string; ruled: boolean; onShow?: () => void; onUnpin?: () => void;
}) {
  const { t } = useTranslation();
  const photo = usePhotoUrl(m.image?.path ?? null);
  const { title, text } = m.announcement ? announcementParts(m.body) : { title: name, text: m.body ?? '' };
  return (
    <View style={[styles.pin, ruled && styles.ruled]}>
      <Text style={styles.pinTitle}>{title}</Text>
      {text ? <Text style={styles.pinText}>{text}</Text> : null}
      {m.image ? (
        <View style={styles.photo}>
          {photo ? <Animated.Image entering={FadeIn.duration(180)} source={{ uri: photo }} style={StyleSheet.absoluteFill} resizeMode="cover" /> : null}
          {m.video ? <Ionicons name="play" size={26} color={TEXT.primary} /> : null}
        </View>
      ) : null}
      {onShow || onUnpin ? (
        <View style={styles.actions}>
          {onShow ? <PinAction label={t('chat.showInChat')} onPress={onShow} /> : null}
          {onUnpin ? <PinAction label={t('chat.unpin')} onPress={onUnpin} /> : null}
        </View>
      ) : null}
    </View>
  );
}

function PinAction({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <PressableScale style={styles.action} scaleTo={0.95} onPress={onPress}>
      <Text style={styles.actionText}>{label}</Text>
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  // Over the title's fade, which reaches up past the thread's top edge.
  wrap: { zIndex: 1, paddingHorizontal: 10, paddingTop: 4, paddingBottom: 6 },
  bar: {
    height: BAR_H, borderRadius: RADIUS.md, backgroundColor: SURFACE.raised,
    flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 14,
  },
  line: { flex: 1, fontFamily: UI_FONT, fontSize: 15, color: TEXT.primary },
  more: { fontFamily: UI_FONT_REGULAR, fontSize: 13, color: TEXT.secondary },

  // Hangs from the bar, over the thread.
  over: { position: 'absolute', left: 0, right: 0, top: BAR_H + 10, bottom: 0, zIndex: 2 },
  dim: { ...StyleSheet.absoluteFill, backgroundColor: 'rgba(0,0,0,0.6)' },
  panel: { marginHorizontal: 10, borderRadius: RADIUS.lg, backgroundColor: SURFACE.raised, overflow: 'hidden' },
  pin: { paddingHorizontal: 18, paddingVertical: 16, gap: 6 },
  ruled: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: LINE.hard },
  pinTitle: { fontFamily: UI_FONT, fontSize: 16, lineHeight: 21, color: TEXT.primary },
  pinText: { fontFamily: UI_FONT_REGULAR, fontSize: 15, lineHeight: 21, color: TEXT.secondary },
  photo: {
    width: 120, height: 120, borderRadius: RADIUS.md, backgroundColor: SURFACE.active, overflow: 'hidden',
    alignItems: 'center', justifyContent: 'center', marginTop: 4,
  },
  actions: { flexDirection: 'row', gap: 8, marginTop: 6 },
  action: { paddingHorizontal: 14, paddingVertical: 8, borderRadius: RADIUS.pill, backgroundColor: SURFACE.active },
  actionText: { fontFamily: UI_FONT, fontSize: 13, color: TEXT.secondary },
});
