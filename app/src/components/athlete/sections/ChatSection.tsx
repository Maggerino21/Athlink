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
 * - Long-press a bubble (`MessageMenu`): a row of emoji to react with; Copy; Report and Block on someone else's; Remove on
 *   your own (anyone's for the team admin). Reactions
 *   sit in small pills under the bubble; tap them to see who gave which
 *   (`ReactionsScreen`), and to take back yours.
 * - A video is its still with a play mark. Installed versions without a video
 *   player (`canVideo`) show it too, and say where to get one that has.
 * - Swipe a message right to answer it; the quote sits inside the new bubble,
 *   and tapping it goes to the original. Typing "@" lists teammates to name.
 * - Scrolled up, new messages do not move what you are reading; an arrow counts
 *   them and takes you back down.
 * - Whoever is typing shows as breathing dots under the last message
 *   (`useTyping`, `TypingBubble`).
 * - An announcement (`AnnouncementCard`) is a card across the thread with no name
 *   or disc: it is from the team. It shows its title; a tap opens the text. Pinned messages sit over the thread
 *   (`PinnedBar`); team admins pin from the hold menu.
 * - The composer rides the keyboard on the UI thread
 *   (react-native-keyboard-controller), sitting above the tab bar when the
 *   keyboard is down.
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { View, Text, StyleSheet, FlatList, ScrollView, Keyboard, TextInput, ActionSheetIOS, Alert, ActivityIndicator, Linking } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import Animated, { FadeIn, FadeInDown, FadeOut, LayoutAnimationConfig, ZoomIn, ZoomOut, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { useReanimatedKeyboardAnimation } from 'react-native-keyboard-controller';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { AthleteStackParamList } from '../../../navigation/RootNavigator';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { Ionicons } from '@expo/vector-icons';
import * as Clipboard from 'expo-clipboard';
import PressableScale from '../../ui/PressableScale';
import Reveal from '../../ui/Reveal';
import haptics from '../../../utils/haptics';
import { time as clock, weekdayDayMonth } from '../../../utils/format';
import { announcementParts, CHAT_REACTIONS, quoteOf, type Chat, type ChatMessage, type ChatReaction, type Member, type Quoted } from '../useChat';
import PinnedBar from '../PinnedBar';
import SwipeToReply from '../SwipeToReply';
import TypingBubble from '../TypingBubble';
import { useTyping } from '../useTyping';
import { findMentions, mentionLabel, typingMention } from '../../../utils/mentions';
import MessageMenu, { type MenuAction, type MenuTarget } from '../MessageMenu';
import { usePhotoUrl, videoUrl } from '../chatImages';
import { asVideo, canVideo, trimVideo, videoLength, VIDEO_MAX_S, VIDEO_PRESET, type PickedVideo } from '../chatVideo';
import { APP_DOWNLOAD_URL } from '../../../utils/links';
import PhotoViewer, { type ViewerPhoto } from '../PhotoViewer';
import { getInitials } from '../../../utils/initials';
import { SURFACE, TEXT, RADIUS } from '../../../utils/tokens';
import { DISPLAY_FONT, UI_FONT, UI_FONT_REGULAR } from '../../../utils/type';

/** Only where the app can play video: the file imports the native player. */
const VideoViewer = canVideo
  ? (require('../VideoViewer') as typeof import('../VideoViewer')).default
  : null;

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
const LIST_PAD = 10;
/** A message this new slides in when it is first drawn; history does not. */
const FRESH_MS = 5000;
/** Scrolled further up than this, you are reading back: new messages leave the thread where it is. */
const AWAY = 80;
/** The row of reaction pills under a bubble, with its gap. */
const REACTIONS_H = 32;
/** The "replying to" strip over the composer. */
const REPLY_H = 50;
const NAME_ROW_H = 46;
/** The quote's fill inside your own near-white bubble; opaque, like every surface. */
const QUOTE_ON_LIGHT = '#DCDDDF';

export default function ChatSection({ chat, show, onShown }: {
  chat: Chat;
  /** Go to this message once it is here. */
  show: string | null; onShown: () => void;
}) {
  const { t } = useTranslation();
  const navigation = useNavigation<NativeStackNavigationProp<AthleteStackParamList>>();
  const insets = useSafeAreaInsets();
  const [text, setText] = useState('');
  const { height } = useReanimatedKeyboardAnimation();
  const [viewing, setViewing] = useState<ViewerPhoto | null>(null);
  const [picking, setPicking] = useState(false);
  const [watching, setWatching] = useState<string | null>(null);
  const [replyTo, setReplyTo] = useState<Quoted | null>(null);
  const [cursor, setCursor] = useState(0);
  const input = useRef<React.ComponentRef<typeof TextInput>>(null);
  const list = useRef<FlatList<ChatMessage>>(null);
  const [held, setHeld] = useState<MenuTarget | null>(null);
  /** The announcements opened to their full text. */
  const [opened, setOpened] = useState<ReadonlySet<string>>(new Set());
  const toggleOpen = useCallback((id: string) => setOpened(prev => {
    const next = new Set(prev);
    if (!next.delete(id)) next.add(id);
    return next;
  }), []);
  const openUp = (id: string) => setOpened(prev => (prev.has(id) ? prev : new Set(prev).add(id)));

  /** Pick from the camera roll, or take one. One tap more than WhatsApp's, no settings. */
  const addPhoto = useCallback(() => {
    if (picking) return;
    haptics.selection();

    const sendVideo = async (v: PickedVideo) => {
      await chat.sendVideo(v.uri, v.secs, replyTo);
      setReplyTo(null);
    };
    // The button shows it is working from the choice until the picture is in
    // the thread: iOS needs a moment to open its library, and longer the first time.
    const busy = async (work: () => Promise<void>) => {
      setPicking(true);
      try {
        await work();
      } catch (e) {
        Alert.alert(t('chat.failed'), e instanceof Error ? e.message : undefined);
      } finally {
        setPicking(false);
      }
    };
    const use = async (res: ImagePicker.ImagePickerResult) => {
      const a = res.canceled ? null : res.assets?.[0];
      if (!a) return;
      if (a.type !== 'video') {
        chat.sendPhoto(a.uri, a.width, a.height, replyTo);
        setReplyTo(null);
        return;
      }
      const v = asVideo(a);
      if (v.secs <= VIDEO_MAX_S) return sendVideo(v);
      Alert.alert(t('chat.videoLongTitle'), t('chat.videoLongBody', { secs: VIDEO_MAX_S }), [
        { text: t('common.cancel'), style: 'cancel' },
        { text: t('chat.videoTrim'), onPress: () => { busy(async () => { const cut = await trimVideo(); if (cut) await sendVideo(cut); }); } },
      ]);
    };

    const options = [t(canVideo ? 'chat.chooseMedia' : 'chat.choosePhoto'), t('chat.takePhoto'), t('common.cancel')];
    ActionSheetIOS.showActionSheetWithOptions({ options, cancelButtonIndex: 2 }, i => {
      if (i === 0) {
        busy(async () => use(await ImagePicker.launchImageLibraryAsync({
          mediaTypes: canVideo ? ['images', 'videos'] : ['images'], quality: 1, exif: false,
          ...(canVideo ? { videoExportPreset: VIDEO_PRESET } : {}),
        })));
      } else if (i === 1) {
        busy(async () => {
          const perm = await ImagePicker.requestCameraPermissionsAsync();
          if (!perm.granted) {
            Alert.alert(t('chat.cameraOffTitle'), t('chat.cameraOffBody'), [
              { text: t('common.cancel'), style: 'cancel' },
              { text: t('chat.openSettings'), onPress: () => Linking.openSettings() },
            ]);
            return;
          }
          await use(await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], quality: 1, exif: false }));
        });
      }
    });
  }, [chat, t, replyTo, picking]);

  const watch = useCallback(async (v: NonNullable<ChatMessage['video']>) => {
    if (!canVideo) {
      Alert.alert(t('chat.videoUpdateTitle'), t('chat.videoUpdateBody'), [
        { text: t('common.cancel'), style: 'cancel' },
        { text: t('chat.videoUpdate'), onPress: () => { Linking.openURL(APP_DOWNLOAD_URL); } },
      ]);
      return;
    }
    const uri = v.localUri ?? (v.path ? await videoUrl(v.path) : null);
    if (uri) setWatching(uri);
    else Alert.alert(t('chat.failed'));
  }, [t]);

  /** Who gave which emoji: yours first, then as the pills are ordered. */
  const showReactions = useCallback((m: ChatMessage) => {
    const people = Object.entries(m.reactions ?? {})
      .filter(([id]) => !chat.blocked.has(id))
      .map(([id, emoji]) => ({ id, emoji, name: chat.members.get(id)?.name ?? '—', mine: id === chat.me }))
      .sort((a, b) => Number(b.mine) - Number(a.mine)
        || CHAT_REACTIONS.indexOf(a.emoji) - CHAT_REACTIONS.indexOf(b.emoji) || a.name.localeCompare(b.name));
    if (people.length) navigation.navigate('Reactions', { messageId: m.id, people });
  }, [chat.blocked, chat.members, chat.me, navigation]);

  // Reading back: where the thread was when you left the bottom, so the arrow
  // can say how many came since.
  const [away, setAway] = useState(false);
  const leftAt = useRef('');
  const onScroll = (y: number) => {
    const next = y > AWAY;
    if (next === away) return;
    leftAt.current = chat.messages[0]?.createdAt ?? '';
    setAway(next);
  };
  const missed = away
    ? chat.messages.filter(m => m.createdAt > leftAt.current && m.senderId !== chat.me).length : 0;
  const toBottom = () => list.current?.scrollToOffset({ offset: 0, animated: true });

  const live = useTyping(chat.messages[0]);
  const typists = live.who.filter(id => !chat.blocked.has(id))
    .map(id => chat.members.get(id)).filter((p): p is Member => !!p?.active);

  // Above the tab bar when the keyboard is down; on the keyboard when it is up.
  const rest = insets.bottom + TAB_BAR + 8;
  const lift = useAnimatedStyle(() => ({ paddingBottom: Math.max(rest, -height.value + 8) }));

  const send = () => {
    if (!text.trim()) return;
    haptics.selection();
    chat.send(text, replyTo);
    live.sent();
    if (away) toBottom();
    setText('');
    setReplyTo(null);
  };

  const startReply = useCallback((m: ChatMessage) => {
    setReplyTo(quoteOf(m));
    input.current?.focus();
  }, []);

  const nameOf = useCallback((id: string) => (id === chat.me ? t('chat.you') : chat.members.get(id)?.short ?? '—'), [chat.me, chat.members, t]);
  /** Who a message is from, in words: a teammate, or the team itself. */
  const fromOf = useCallback((m: { senderId: string; announcement?: boolean }) => (
    m.announcement ? t('chat.announcement') : nameOf(m.senderId)), [nameOf, t]);
  /** What a quote says: the words, "Photo", or that there is nothing to show. */
  const quoteText = useCallback((q: Quoted) => (
    q.deleted ? t('chat.removed')
      : (!q.announcement && chat.blocked.has(q.senderId)) || chat.reported.has(q.id) ? t('chat.quoteHidden')
        : q.announcement ? announcementParts(q.body).title : q.body ?? t(q.video ? 'chat.video' : 'chat.photo')
  ), [chat.blocked, chat.reported, t]);

  // The name list: teammates matching what is typed after "@".
  const typing = typingMention(text, cursor);
  const people = typing
    ? [...chat.members.values()]
      .filter(p => p.active && p.id !== chat.me && !chat.blocked.has(p.id))
      .filter(p => p.name.toLocaleLowerCase().split(' ').some(w => w.startsWith(typing.query.toLocaleLowerCase())))
      .sort((a, b) => a.name.localeCompare(b.name))
    : [];
  const pickName = (p: Member) => {
    if (!typing) return;
    const start = `${text.slice(0, typing.start)}@${mentionLabel(p, chat.members.values())} `;
    setText(start + text.slice(cursor).replace(/^ /, ''));
    setCursor(start.length);
  };

  const setPin = useCallback(async (id: string, value: boolean) => {
    const err = await chat.pin(id, value);
    if (err) { haptics.error(); Alert.alert(t('chat.failed'), err); } else haptics.success();
  }, [chat.pin, t]); // eslint-disable-line react-hooks/exhaustive-deps

  const onLongPress = useCallback((m: ChatMessage, y: number, height: number) => {
    if (m.deleted || m.status !== 'sent') return;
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
    const actions: MenuAction[] = [
      { label: t('chat.reply'), run: () => startReply(m) },
      ...(m.body ? [{ label: t('chat.copy'), run: () => { Clipboard.setStringAsync(m.body!); } }] : []),
      ...(!mine ? [
        { label: t('chat.report'), run: report },
        // Nobody to block: it is from the team.
        ...(m.announcement ? [] : [{ label: t('chat.blockName', { name: first }), run: block }]),
      ] : []),
      ...(chat.canModerate ? [{ label: t(m.pinnedAt ? 'chat.unpin' : 'chat.pin'), run: () => setPin(m.id, !m.pinnedAt) }] : []),
      ...(mine || chat.canModerate ? [{ label: t('chat.remove'), run: remove, destructive: true }] : []),
    ];
    Keyboard.dismiss();
    setHeld({
      id: m.id, mine: mine && !m.announcement, y, height, actions,
      chosen: chat.me ? m.reactions?.[chat.me] ?? null : null,
      bubble: (
        <View style={styles.lifted}>
          <MessageRow m={m} mine={mine} t={t} members={chat.members} open={opened.has(m.id)} still quote={m.reply ? { name: fromOf(m.reply), text: quoteText(m.reply) } : null} />
        </View>
      ),
    });
  }, [chat, t, startReply, fromOf, quoteText, setPin, opened]);

  const msgs = chat.messages;

  /** Tapping a quote goes to the original, if it is among the messages loaded. */
  const goTo = (id: string) => {
    const index = msgs.findIndex(x => x.id === id);
    if (index >= 0) list.current?.scrollToIndex({ index, viewPosition: 0.5, animated: true });
  };

  // A tapped announcement: go to it as soon as the thread has it.
  const here = !!show && msgs.some(x => x.id === show);
  useEffect(() => {
    if (!here || !show) return;
    const timer = setTimeout(() => { goTo(show); openUp(show); onShown(); }, 350);
    return () => clearTimeout(timer);
  }, [here, show]); // eslint-disable-line react-hooks/exhaustive-deps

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

      <View style={styles.thread}>
      <PinnedBar
        pins={chat.pins}
        nameOf={fromOf}
        canUnpin={chat.canModerate}
        canShow={id => msgs.some(x => x.id === id)}
        onShow={id => { goTo(id); openUp(id); }}
        onUnpin={id => setPin(id, false)}
        onOpen={() => Keyboard.dismiss()}
      />
      <Reveal ready={chat.loaded} moved={chat.pins.length > 0}>
        <FlatList
          ref={list}
          inverted
          // Rows are measured as they are drawn: jump near first, then land on it.
          onScrollToIndexFailed={({ index, averageItemLength }) => {
            list.current?.scrollToOffset({ offset: averageItemLength * index, animated: true });
            setTimeout(() => list.current?.scrollToIndex({ index, viewPosition: 0.5, animated: true }), 350);
          }}
          data={msgs}
          keyExtractor={m => m.clientId}
          keyboardDismissMode="interactive"
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
          contentContainerStyle={styles.list}
          onScroll={e => onScroll(e.nativeEvent.contentOffset.y)}
          scrollEventThrottle={32}
          // Only while reading back: at the bottom the thread should move.
          // Index 0 is the typing bubble.
          maintainVisibleContentPosition={away ? { minIndexForVisible: 1 } : undefined}
          onEndReached={() => chat.loadOlder()}
          onEndReachedThreshold={0.5}
          // The list is upside down: its header is at the foot of the thread.
          ListHeaderComponent={<TypingBubble people={typists} />}
          ListEmptyComponent={<Text style={styles.empty}>{t('chat.empty')}</Text>}
          renderItem={({ item, index }) => {
            const newer = msgs[index - 1];
            const older = msgs[index + 1];
            const mine = item.senderId === chat.me && !item.announcement;
            const newDay = !older || !sameDay(older.createdAt, item.createdAt);
            const startsGroup = newDay || !older || !sameSender(older, item) || gap(older, item) > GROUP_MS;
            const endsGroup = !newer || !sameSender(newer, item) || gap(item, newer) > GROUP_MS
              || !sameDay(item.createdAt, newer.createdAt);
            return (
              <Bubble
                m={item}
                mine={mine}
                name={!mine && !item.announcement && startsGroup ? chat.members.get(item.senderId)?.short ?? '—' : null}
                initials={!mine && !item.announcement && endsGroup ? getInitials(chat.members.get(item.senderId)?.name ?? '') || '?' : null}
                showTime={endsGroup}
                day={newDay ? dayLabel(item.createdAt, t) : null}
                t={t}
                onLongPress={onLongPress}
                onRetry={chat.retry}
                me={chat.me}
                blocked={chat.blocked}
                members={chat.members}
                quote={item.reply ? { name: fromOf(item.reply), text: quoteText(item.reply) } : null}
                onOpenQuote={goTo}
                open={opened.has(item.id)}
                onToggle={toggleOpen}
                onReply={startReply}
                onOpenReactions={showReactions}
                onOpenPhoto={setViewing}
                onOpenVideo={watch}
              />
            );
          }}
        />
      </Reveal>
      </View>

      <View>
      {away && !people.length ? (
        <Animated.View entering={ZoomIn.duration(160)} exiting={ZoomOut.duration(120)} style={styles.down}>
          <PressableScale style={styles.downBtn} scaleTo={0.9} onPress={toBottom}>
            {missed > 0 ? <Text style={styles.downCount}>{missed > 99 ? '99+' : missed}</Text> : null}
            <Ionicons name="arrow-down" size={18} color={TEXT.primary} />
          </PressableScale>
        </Animated.View>
      ) : null}
      {people.length ? (
        <Animated.View entering={FadeInDown.duration(140)} exiting={FadeOut.duration(100)} style={styles.people}>
          <ScrollView keyboardShouldPersistTaps="always" showsVerticalScrollIndicator={false}>
            {people.map(p => (
              <PressableScale key={p.id} style={styles.person} scaleTo={0.98} onPress={() => pickName(p)}>
                <View style={styles.personDisc}>
                  <Text allowFontScaling={false} style={styles.avatarText}>{getInitials(p.name) || '?'}</Text>
                </View>
                <Text numberOfLines={1} style={styles.personName}>{p.name}</Text>
              </PressableScale>
            ))}
          </ScrollView>
        </Animated.View>
      ) : null}
      <ReplyStrip
        title={replyTo ? t('chat.replyingTo', { name: fromOf(replyTo) }) : null}
        text={replyTo ? quoteText(replyTo) : ''}
        onCancel={() => setReplyTo(null)}
      />
      <View style={styles.composer}>
        <PressableScale style={styles.photoBtn} scaleTo={0.9} haptic="none" onPress={addPhoto}>
          {picking ? (
            <Animated.View key="busy" entering={FadeIn.duration(150)}><ActivityIndicator size="small" color={TEXT.secondary} /></Animated.View>
          ) : (
            <Animated.View key="icon" entering={FadeIn.duration(150)}><Ionicons name="image-outline" size={21} color={TEXT.secondary} /></Animated.View>
          )}
        </PressableScale>
        <TextInput
          ref={input}
          value={text}
          onSelectionChange={e => setCursor(e.nativeEvent.selection.end)}
          onChangeText={v => { setText(v); live.typed(v); }}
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
      </View>

      <PhotoViewer photo={viewing} onClose={() => setViewing(null)} />
      {VideoViewer ? <VideoViewer uri={watching} onClose={() => setWatching(null)} /> : null}
      <MessageMenu
        target={held}
        inset={{ left: LIST_PAD + GUTTER, right: LIST_PAD }}
        onReact={chat.react}
        onClose={() => setHeld(null)}
      />
    </Animated.View>
  );
}

type OpenVideo = (v: NonNullable<ChatMessage['video']>) => void;

function Bubble({ m, open, onToggle, mine, name, initials, showTime, day, t, me, blocked, members, quote, onOpenQuote, onReply, onOpenReactions, onLongPress, onRetry, onOpenPhoto, onOpenVideo }: {
  m: ChatMessage; mine: boolean; name: string | null;
  open: boolean; onToggle: (id: string) => void;
  /** Set on the last message of someone else's group: that is where the disc sits. */
  initials: string | null; showTime: boolean; day: string | null;
  t: TFunction; me: string | null; blocked: Set<string>; members: Map<string, Member>;
  quote: QuoteLines | null; onOpenQuote: (id: string) => void; onReply: (m: ChatMessage) => void;
  onOpenReactions: (m: ChatMessage) => void;
  onLongPress: (m: ChatMessage, y: number, height: number) => void; onRetry: (clientId: string) => void;
  onOpenPhoto: (p: ViewerPhoto) => void; onOpenVideo: OpenVideo;
}) {
  const row = useRef<React.ComponentRef<typeof View>>(null);
  const reply = useCallback(() => onReply(m), [onReply, m]);
  return (
    <Animated.View entering={m.status === 'sending' ? FadeIn.duration(160)
      : Date.now() - Date.parse(m.createdAt) < FRESH_MS ? FadeInDown.duration(200) : undefined}>
      {day ? <Text style={styles.day}>{day}</Text> : null}
      {name ? <Text style={styles.name}>{name}</Text> : null}
      <SwipeToReply enabled={m.status === 'sent' && !m.deleted} onReply={reply}>
      <View ref={row} collapsable={false}>
        <MessageRow
          m={m} open={open} onToggle={() => onToggle(m.id)} mine={mine} t={t} initials={initials} members={members} quote={quote}
          onOpenQuote={m.reply ? () => onOpenQuote(m.reply!.id) : undefined}
          onLongPress={() => row.current?.measureInWindow((_x, y, _w, h) => onLongPress(m, y, h))}
          onRetry={() => onRetry(m.clientId)}
          onOpenPhoto={onOpenPhoto}
          onOpenVideo={onOpenVideo}
        />
      </View>
      <Reactions m={m} mine={mine} me={me} blocked={blocked} onOpen={onOpenReactions} />
      </SwipeToReply>
      {m.status === 'failed' ? (
        <Text style={[styles.meta, styles.metaMine]}>{t('chat.notSent')}</Text>
      ) : showTime ? (
        <Text style={[styles.meta, mine && styles.metaMine, m.announcement && styles.metaTeam]}>
          {m.status === 'sending' ? t('chat.sending') : clock(m.createdAt)}
        </Text>
      ) : null}
    </Animated.View>
  );
}

/** The bubble or photo alone, on its side. Also what MessageMenu lifts out. */
function MessageRow({ m, open, still, onToggle, mine, t, initials, members, quote, onOpenQuote, onLongPress, onRetry, onOpenPhoto, onOpenVideo }: {
  m: ChatMessage; mine: boolean; t: TFunction; initials?: string | null;
  /** Announcements: opened to the text. `still` draws it as it is, without moving. */
  open?: boolean; still?: boolean; onToggle?: () => void;
  members: Map<string, Member>; quote: QuoteLines | null; onOpenQuote?: () => void;
  onLongPress?: () => void; onRetry?: () => void; onOpenPhoto?: (p: ViewerPhoto) => void; onOpenVideo?: OpenVideo;
}) {
  if (m.announcement) return <AnnouncementCard m={m} t={t} open={!!open} still={still} onToggle={onToggle} onLongPress={onLongPress} />;
  const hasText = !!m.body || m.deleted;
  const avatar = initials ? (
    <View style={styles.avatar}>
      <Text allowFontScaling={false} style={styles.avatarText}>{initials}</Text>
    </View>
  ) : null;
  const quoted = quote && !m.deleted ? <Quote q={quote} light={mine} onPress={onOpenQuote} /> : null;
  return (
    <>
      {/* A photo has no bubble to hold the quote, so it gets one of its own. */}
      {quoted && !hasText ? (
        <View style={[styles.row, mine ? styles.rowMine : styles.rowTheirs]}>
          <View style={[styles.bubble, styles.bubbleQuoting, mine ? styles.bubbleMine : styles.bubbleTheirs]}>{quoted}</View>
        </View>
      ) : null}
      {m.image && !m.deleted ? (
        <View style={[styles.row, mine ? styles.rowMine : styles.rowTheirs]}>
          {hasText ? null : avatar}
          <PhotoTile m={m} onLongPress={onLongPress} onRetry={onRetry} onOpen={onOpenPhoto} onOpenVideo={onOpenVideo} />
        </View>
      ) : null}
      {hasText ? (
        <View style={[styles.row, mine ? styles.rowMine : styles.rowTheirs]}>
          {avatar}
          <PressableScale
            style={[styles.bubble, mine ? styles.bubbleMine : styles.bubbleTheirs, quoted && styles.bubbleQuoting, m.deleted && styles.bubbleGone]}
            scaleTo={0.98}
            haptic="none"
            onLongPress={m.deleted || m.status !== 'sent' ? undefined : onLongPress}
            onPress={m.status === 'failed' ? onRetry : undefined}
          >
            {quoted}
            <Text style={[styles.body, mine && styles.bodyMine, m.deleted && styles.bodyGone, quoted && styles.bodyQuoting]}>
              {m.deleted ? t('chat.removed') : withMentions(m, members)}
            </Text>
          </PressableScale>
        </View>
      ) : null}
    </>
  );
}

/** From the team, to everyone: across the thread, with no name on it. The title until it is tapped. */
function AnnouncementCard({ m, t, open, still, onToggle, onLongPress }: {
  m: ChatMessage; t: TFunction; open: boolean; still?: boolean; onToggle?: () => void; onLongPress?: () => void;
}) {
  const { title, text } = announcementParts(m.body);
  const more = !!text && !m.deleted;
  // The text is laid out at full height all along; only the window onto it grows.
  const full = useSharedValue(0);
  const shown = useSharedValue(open ? 1 : 0);
  useEffect(() => { shown.value = withTiming(open ? 1 : 0, { duration: 220 }); }, [open, shown]);
  const room = useAnimatedStyle(() => ({ height: full.value * shown.value, opacity: shown.value }));
  const turn = useAnimatedStyle(() => ({ transform: [{ rotate: `${shown.value * 180}deg` }] }));
  return (
    <PressableScale
      style={[styles.team, m.deleted && styles.bubbleGone]}
      scaleTo={0.985}
      haptic={more ? undefined : 'none'}
      onPress={more ? onToggle : undefined}
      onLongPress={m.deleted ? undefined : onLongPress}
    >
      <View style={styles.teamHead}>
        <Ionicons name="megaphone" size={14} color={TEXT.secondary} />
        <Text style={styles.teamLabel}>{t('chat.announcement')}</Text>
        {more ? <Animated.View style={turn}><Ionicons name="chevron-down" size={16} color={TEXT.tertiary} /></Animated.View> : null}
      </View>
      {m.deleted ? <Text style={[styles.body, styles.bodyGone]}>{t('chat.removed')}</Text>
        : <Text style={styles.teamTitle}>{title}</Text>}
      {!more ? null : still ? (open ? <Text style={styles.teamText}>{text}</Text> : null) : (
        <Animated.View style={[styles.teamRoom, room]}>
          <View style={styles.teamFull} onLayout={e => { full.value = e.nativeEvent.layout.height; }}>
            <Text style={styles.teamText}>{text}</Text>
          </View>
        </Animated.View>
      )}
    </PressableScale>
  );
}

interface QuoteLines { name: string; text: string }

function Quote({ q, light, onPress }: { q: QuoteLines; light: boolean; onPress?: () => void }) {
  return (
    <PressableScale style={[styles.quote, light && styles.quoteLight]} scaleTo={0.98} onPress={onPress}>
      <Text numberOfLines={1} style={[styles.quoteName, light && styles.bodyMine]}>{q.name}</Text>
      <Text numberOfLines={2} style={[styles.quoteText, light && styles.quoteTextLight]}>{q.text}</Text>
    </PressableScale>
  );
}

/** The text with each "@name" set heavier. Only names the server kept count. */
function withMentions(m: ChatMessage, members: Map<string, Member>): React.ReactNode {
  const text = m.body ?? '';
  if (!m.mentions?.length) return text;
  const out: React.ReactNode[] = [];
  let at = 0;
  for (const x of findMentions(text, members.values())) {
    if (!m.mentions.includes(x.id)) continue;
    out.push(text.slice(at, x.start), <Text key={x.start} style={styles.mention}>{text.slice(x.start, x.end)}</Text>);
    at = x.end;
  }
  out.push(text.slice(at));
  return out;
}

/** "Replying to Emil", over the composer. Slides open and shut. */
function ReplyStrip({ title, text, onCancel }: { title: string | null; text: string; onCancel: () => void }) {
  const open = !!title;
  // What it said stays drawn while it closes.
  const last = useRef({ title, text });
  if (title) last.current = { title, text };
  const h = useSharedValue(0);
  useEffect(() => { h.value = withTiming(open ? REPLY_H : 0, { duration: 180 }); }, [open, h]);
  const room = useAnimatedStyle(() => ({ height: h.value, opacity: h.value / REPLY_H }));
  return (
    <Animated.View style={[styles.strip, room]} pointerEvents={open ? 'auto' : 'none'}>
      <View style={styles.stripInner}>
        <View style={styles.stripText}>
          <Text numberOfLines={1} style={styles.quoteName}>{last.current.title}</Text>
          <Text numberOfLines={1} style={styles.quoteText}>{last.current.text}</Text>
        </View>
        <PressableScale style={styles.stripClose} scaleTo={0.9} onPress={onCancel}>
          <Ionicons name="close" size={20} color={TEXT.secondary} />
        </PressableScale>
      </View>
    </Animated.View>
  );
}

/** One pill per emoji people have given. Room for it opens and closes smoothly. */
function Reactions({ m, mine, me, blocked, onOpen }: {
  m: ChatMessage; mine: boolean; me: string | null; blocked: Set<string>;
  onOpen: (m: ChatMessage) => void;
}) {
  const given = m.deleted ? [] : Object.entries(m.reactions ?? {}).filter(([who]) => !blocked.has(who));
  const used = CHAT_REACTIONS
    .map(e => ({ e, n: given.filter(([, x]) => x === e).length }))
    .filter(x => x.n > 0);
  const any = used.length > 0;
  const height = useSharedValue(any ? REACTIONS_H : 0);
  useEffect(() => { height.value = withTiming(any ? REACTIONS_H : 0, { duration: 180 }); }, [any, height]);
  const room = useAnimatedStyle(() => ({ height: height.value }));
  const chosen = me ? m.reactions?.[me] : undefined;
  return (
    <LayoutAnimationConfig skipEntering>
      <Animated.View style={[styles.reactions, m.announcement ? styles.reactionsTeam : mine ? styles.reactionsMine : styles.reactionsTheirs, room]}>
        {used.map(({ e, n }) => (
          <Animated.View key={e} entering={ZoomIn.duration(180)} exiting={ZoomOut.duration(120)}>
            <PressableScale
              style={[styles.reaction, chosen === e && styles.reactionMine]}
              scaleTo={0.9}
              onPress={() => onOpen(m)}
            >
              <Text allowFontScaling={false} style={styles.reactionEmoji}>{e}</Text>
              {n > 1 ? <Text allowFontScaling={false} style={styles.reactionCount}>{n}</Text> : null}
            </PressableScale>
          </Animated.View>
        ))}
      </Animated.View>
    </LayoutAnimationConfig>
  );
}

/** A photo in the thread: the phone's own file while it uploads, then the stored copy. */
function PhotoTile({ m, onLongPress, onRetry, onOpen, onOpenVideo }: {
  m: ChatMessage; onLongPress?: () => void; onRetry?: () => void; onOpen?: (p: ViewerPhoto) => void;
  onOpenVideo?: OpenVideo;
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
      onPress={m.status === 'failed' ? onRetry : m.video ? () => onOpenVideo?.(m.video!) : uri ? () => onOpen?.({ uri, w: img.w, h: img.h }) : undefined}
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
      ) : m.video ? (
        <View style={styles.play} pointerEvents="none">
          <View style={styles.playDisc}><Ionicons name="play" size={24} color={TEXT.primary} style={styles.playMark} /></View>
        </View>
      ) : null}
      {m.video ? (
        <View style={styles.length} pointerEvents="none">
          <Text allowFontScaling={false} style={styles.lengthText}>{videoLength(m.video.secs)}</Text>
        </View>
      ) : null}
    </PressableScale>
  );
}

/** One person's run of messages. An announcement is never part of one. */
function sameSender(a: ChatMessage, b: ChatMessage): boolean {
  return a.senderId === b.senderId && !a.announcement && !b.announcement;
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

  thread: { flex: 1 },
  team: {
    borderRadius: RADIUS.lg, backgroundColor: SURFACE.raised, paddingHorizontal: 18, paddingVertical: 16,
    marginTop: 10, marginBottom: 2,
  },
  teamHead: { flexDirection: 'row', alignItems: 'center', gap: 7, marginBottom: 6 },
  teamRoom: { overflow: 'hidden' },
  teamFull: { position: 'absolute', left: 0, right: 0, top: 0 },
  teamLabel: { flex: 1, fontFamily: UI_FONT, fontSize: 12, color: TEXT.secondary },
  teamTitle: { fontFamily: DISPLAY_FONT, fontSize: 20, lineHeight: 26, color: TEXT.primary, letterSpacing: -0.4 },
  teamText: { paddingTop: 6, fontFamily: UI_FONT_REGULAR, fontSize: 16, lineHeight: 22, color: TEXT.primary },
  metaTeam: { marginLeft: 0, marginRight: 0, textAlign: 'center' },
  reactionsTeam: { justifyContent: 'center' },

  list: { paddingHorizontal: LIST_PAD, paddingVertical: 8 },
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

  bubbleQuoting: { paddingHorizontal: 6, paddingTop: 6 },
  bodyQuoting: { paddingHorizontal: 8 },
  mention: { fontFamily: 'Inter_600SemiBold' },
  quote: { borderRadius: 14, paddingHorizontal: 10, paddingVertical: 7, marginBottom: 5, backgroundColor: SURFACE.active },
  quoteLight: { backgroundColor: QUOTE_ON_LIGHT },
  quoteName: { fontFamily: UI_FONT, fontSize: 13, lineHeight: 17, color: TEXT.primary },
  quoteText: { fontFamily: UI_FONT_REGULAR, fontSize: 14, lineHeight: 18, color: TEXT.secondary },
  quoteTextLight: { color: SURFACE.active },

  strip: { overflow: 'hidden', justifyContent: 'flex-end' },
  stripInner: { height: REPLY_H, flexDirection: 'row', alignItems: 'center', paddingLeft: 20, paddingRight: 10 },
  stripText: { flex: 1 },
  stripClose: { width: 42, height: 42, alignItems: 'center', justifyContent: 'center' },

  down: { position: 'absolute', right: 10, bottom: '100%', marginBottom: 8 },
  downBtn: {
    height: 42, minWidth: 42, paddingHorizontal: 12, borderRadius: RADIUS.pill, backgroundColor: SURFACE.active,
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 5,
  },
  downCount: { fontFamily: UI_FONT, fontSize: 14, color: TEXT.primary },
  // Floats over the thread, on top of the composer.
  people: {
    position: 'absolute', left: 10, right: 10, bottom: '100%', maxHeight: NAME_ROW_H * 4.5,
    borderRadius: RADIUS.md, overflow: 'hidden', backgroundColor: SURFACE.active,
  },
  person: { height: NAME_ROW_H, flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 12 },
  personDisc: { width: AVATAR, height: AVATAR, borderRadius: RADIUS.pill, backgroundColor: SURFACE.raised, alignItems: 'center', justifyContent: 'center' },
  personName: { flex: 1, fontFamily: UI_FONT, fontSize: 16, color: TEXT.primary },

  lifted: { paddingHorizontal: LIST_PAD },
  reactions: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  reactionsMine: { justifyContent: 'flex-end' },
  reactionsTheirs: { paddingLeft: GUTTER },
  // Same pill as the fine box: yours is the brighter one, no colour.
  reaction: {
    flexDirection: 'row', alignItems: 'center', gap: 4, height: 26, paddingHorizontal: 8,
    borderRadius: RADIUS.pill, backgroundColor: SURFACE.active,
  },
  reactionMine: { backgroundColor: TEXT.faint },
  reactionEmoji: { fontSize: 14 },
  reactionCount: { fontFamily: UI_FONT_REGULAR, fontSize: 12, color: TEXT.primary },

  photo: { borderRadius: 18, overflow: 'hidden', backgroundColor: SURFACE.raised },
  photoBusy: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(0,0,0,0.35)' },

  // Marks on a picture, so see-through is right here: they are not surfaces.
  play: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center' },
  playDisc: { width: 52, height: 52, borderRadius: 26, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(0,0,0,0.55)' },
  playMark: { marginLeft: 3 },
  length: { position: 'absolute', right: 8, bottom: 8, borderRadius: RADIUS.pill, paddingHorizontal: 8, paddingVertical: 3, backgroundColor: 'rgba(0,0,0,0.55)' },
  lengthText: { fontFamily: UI_FONT, fontSize: 12, color: TEXT.primary },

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
