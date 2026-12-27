/**
 * useChat — the team chat, for the signed-in player.
 *
 * - **Source of truth** is `messages` (supabase/migrations/…_team_chat.sql).
 *   The latest page loads on mount; older pages load as you scroll up.
 * - **Live delivery** is Realtime Broadcast on the private topic
 *   `chat:<club_id>`, fed by a trigger. A broadcast missed while the phone was
 *   asleep is caught by refetching the latest page whenever the app comes back
 *   to the foreground or the channel reconnects.
 * - **Sending is optimistic.** The bubble appears at once with a `client_id`
 *   the phone made; the server stores that id (unique), so the broadcast echo
 *   replaces the bubble instead of doubling it, and a retry can never post
 *   twice. A send that fails stays on screen as "not sent", tap to retry.
 *
 * - **Blocking and reporting** hide things on this phone only. The server skips
 *   a blocked person's notifications and unread count; the words are filtered
 *   here, because the live channel and the cache carry everybody's.
 *
 * - **Reactions** are one emoji per person per message, written through
 *   `set_message_reaction` and delivered as a `reaction` event on the same
 *   channel. Optimistic, like sending; a failed one is put back.
 *
 * - **Replies** carry a copy of the message they answer, read from that row by
 *   the server; removing the original empties the quotes here too.
 * - **Videos** are a photo message (the still, in `image`) with a `video` on
 *   top, so a phone that cannot play one still shows something.
 * - **While the app is open** a message makes no notification (App.tsx): it is
 *   felt instead (`feelIncoming`), and counted on the tab. Muted, it is felt only
 *   when the chat is on screen.
 * - **Mentions** are worked out from the text when it is sent (utils/mentions).
 *
 * - **Announcements** are messages from the team: `announcement` is set, the
 *   title is the body's first line (`announcementParts`), and blocking the admin
 *   who wrote it does not hide it. **Pins** are their own short list, since a
 *   pinned message can be older than the page that is loaded.
 *
 * One instance lives in HomeScreen (it also feeds the tab badge) and is handed
 * to ChatSection, so the subscription survives switching tabs.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState } from 'react-native';
import * as Notifications from 'expo-notifications';
import type { RealtimeChannel } from '@supabase/supabase-js';
import { useAuth } from '../../context/AuthContext';
import { supabase } from '../../lib/supabase';
import { readCache, writeCache } from '../../utils/cache';
import { findMentions } from '../../utils/mentions';
import { setChatOpen } from '../../utils/chatOpen';
import { feelIncoming } from './incoming';
import { notifyPollsChanged, pollsChangedElsewhere } from './usePolls';
import { preparePhoto, primePhotoUrls, uploadPhoto } from './chatImages';
import { uploadVideo, videoStill } from './chatVideo';

/** Kept in step with the CHECK on message_reactions. */
export const CHAT_REACTIONS = ['👍', '❤️', '😂', '🔥', '👏', '💀'] as const;
export type ChatReaction = (typeof CHAT_REACTIONS)[number];

export interface ChatMessage {
  id: string;            // the row id; the client_id until the server answers
  clientId: string;
  senderId: string;
  body: string | null;   // null once removed
  createdAt: string;
  deleted: boolean;
  status: 'sent' | 'sending' | 'failed';
  /** A photo. `path` is the stored file (null until uploaded); `localUri` is
   *  the picked file on this phone, drawn while it uploads. */
  image?: { path: string | null; localUri?: string; w: number; h: number };
  /** Set when `image` is the still of a video. */
  video?: { path: string | null; localUri?: string; secs: number };
  /** Who reacted with what, by profile id. Undefined when the row came over the
   *  live channel, which does not carry them. */
  reactions?: Record<string, ChatReaction>;
  /** Teammates named with "@" in the text. */
  mentions?: string[];
  /** The message this one answers. */
  reply?: Quoted | null;
  /** From the team rather than a person. Never show `senderId` for it. */
  announcement?: boolean;
  pinnedAt?: string | null;
}

/** An announcement's title, and the text under it. */
export function announcementParts(body: string | null): { title: string; text: string } {
  const [title, ...rest] = (body ?? '').split('\n');
  return { title, text: rest.join('\n') };
}

export interface Quoted { id: string; senderId: string; body: string | null; photo: boolean; video?: boolean; deleted: boolean; announcement?: boolean }

export const quoteOf = (m: ChatMessage): Quoted =>
  ({ id: m.id, senderId: m.senderId, body: m.body, photo: !!m.image, video: !!m.video, deleted: m.deleted, announcement: m.announcement });

export interface Member {
  id: string; name: string; avatarUrl: string | null;
  /** What the thread calls them: a first name, or "Former player" in full. */
  short: string;
  /** Still in the team. */
  active: boolean;
}

const PAGE = 50;

type Row = {
  id: string; client_id: string; sender_id: string; body: string | null;
  created_at: string; deleted_at: string | null;
  image_path?: string | null; image_w?: number | null; image_h?: number | null;
  video_path?: string | null; video_secs?: number | null;
  mentions?: string[] | null;
  announcement?: boolean; pinned_at?: string | null;
  reply?: { id: string; sender_id: string; body: string | null; image_path: string | null; video_path?: string | null; deleted_at: string | null; announcement?: boolean } | null;
  message_reactions?: { profile_id: string; emoji: ChatReaction }[];
};

const COLUMNS = `id, client_id, sender_id, body, created_at, deleted_at, image_path, image_w, image_h, video_path, video_secs, mentions, announcement, pinned_at,
  reply:reply_to(id, sender_id, body, image_path, video_path, deleted_at, announcement),
  message_reactions(profile_id, emoji)`;

const fromRow = (r: Row): ChatMessage => ({
  id: r.id, clientId: r.client_id, senderId: r.sender_id, body: r.body,
  createdAt: r.created_at, deleted: !!r.deleted_at, status: 'sent',
  image: r.image_path ? { path: r.image_path, w: r.image_w ?? 1, h: r.image_h ?? 1 } : undefined,
  video: r.video_path ? { path: r.video_path, secs: r.video_secs ?? 0 } : undefined,
  mentions: r.mentions ?? [],
  announcement: !!r.announcement, pinnedAt: r.pinned_at ?? null,
  reply: r.reply ? {
    id: r.reply.id, senderId: r.reply.sender_id, body: r.reply.body,
    photo: !!r.reply.image_path, video: !!r.reply.video_path, deleted: !!r.reply.deleted_at, announcement: !!r.reply.announcement,
  } : null,
  reactions: r.message_reactions
    ? Object.fromEntries(r.message_reactions.map(x => [x.profile_id, x.emoji]))
    : undefined,
});

/** A message was removed: no quote of it may keep the words. */
const emptyQuotes = (list: ChatMessage[], id: string): ChatMessage[] =>
  list.map(m => (m.reply?.id === id ? { ...m, reply: { ...m.reply, body: null, photo: false, video: false, deleted: true } } : m));

/** One person's reaction set, or taken back (null). */
const withReaction = (m: ChatMessage, who: string, emoji: ChatReaction | null): ChatMessage => {
  const reactions = { ...m.reactions };
  if (emoji) reactions[who] = emoji; else delete reactions[who];
  return { ...m, reactions };
};

/** RFC 4122 v4 from Math.random — unique enough to tell a phone's sends apart. */
export function uuid(): string {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => {
    const r = (Math.random() * 16) | 0;
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  });
}

/**
 * Merge rows into the list (newest first), by client_id: a server row replaces
 * its optimistic twin; anything still sending or failed is kept.
 */
function merge(list: ChatMessage[], incoming: ChatMessage[]): ChatMessage[] {
  const byClient = new Map(list.map(m => [m.clientId, m]));
  for (const m of incoming) {
    // Keep drawing the photo from the phone's own file once the server row
    // arrives, so the bubble never blinks while the stored copy loads.
    const prev = byClient.get(m.clientId);
    const next = m.reactions ? m : { ...m, reactions: prev?.reactions };
    byClient.set(m.clientId, prev?.image?.localUri && m.image
      ? { ...next, image: { ...m.image, localUri: prev.image.localUri },
        video: m.video && { ...m.video, localUri: prev.video?.localUri } }
      : next);
  }
  return [...byClient.values()].sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
}

/** The pins after this message changed: in, out, or as it was. Newest pin first. */
function withPin(pins: ChatMessage[], m: ChatMessage): ChatMessage[] {
  const rest = pins.filter(p => p.id !== m.id);
  if (!m.pinnedAt || m.deleted) return rest.length === pins.length ? pins : rest;
  return [m, ...rest].sort((a, b) => ((a.pinnedAt ?? '') < (b.pinnedAt ?? '') ? 1 : -1));
}

export function useChat(isActive: boolean) {
  const { profile } = useAuth();
  const club = profile?.club_id ?? null;
  const me = profile?.id ?? null;

  const [messages, setMessages] = useState<ChatMessage[]>(
    () => (me && readCache<ChatMessage[]>(me, 'chat')) || [],
  );
  const [pins, setPins] = useState<ChatMessage[]>(
    () => (me && readCache<ChatMessage[]>(me, 'chat-pins')) || [],
  );
  const messagesRef = useRef(messages);
  messagesRef.current = messages;
  const [members, setMembers] = useState<Map<string, Member>>(new Map());
  const [loaded, setLoaded] = useState(messages.length > 0);
  const [hasOlder, setHasOlder] = useState(true);
  const [unread, setUnread] = useState(0);
  const [muted, setMutedState] = useState(false);
  const mutedRef = useRef(muted);
  mutedRef.current = muted;
  const [canModerate, setCanModerate] = useState(false);
  /** People this player blocked, and messages they reported. Both are hidden. */
  const [blocked, setBlockedIds] = useState<Set<string>>(
    () => new Set((me && readCache<string[]>(me, 'chat-blocked')) || []),
  );
  const [reported, setReported] = useState<Set<string>>(
    () => new Set((me && readCache<string[]>(me, 'chat-reported')) || []),
  );
  const blockedRef = useRef(blocked);
  blockedRef.current = blocked;
  if (me) primePhotoUrls(me);
  const activeRef = useRef(isActive);
  activeRef.current = isActive;

  const loadLatest = useCallback(async () => {
    if (!club) return;
    const { data, error } = await supabase.from('messages')
      .select(COLUMNS)
      .eq('club_id', club).order('created_at', { ascending: false }).limit(PAGE);
    // Beside it, not before it: the thread does not wait for the pins.
    supabase.from('messages').select(COLUMNS)
      .eq('club_id', club).not('pinned_at', 'is', null).is('deleted_at', null)
      .order('pinned_at', { ascending: false }).limit(20)
      .then(res => { if (res.data) setPins((res.data as unknown as Row[]).map(fromRow)); }, () => {});
    setLoaded(true);
    if (error) return; // keep what is on screen
    setMessages(prev => merge(prev, (data as unknown as Row[]).map(fromRow)));
    if ((data ?? []).length < PAGE) setHasOlder(false);
  }, [club]);

  const loadMembers = useCallback(async () => {
    if (!club) return;
    const [{ data }, meRes] = await Promise.all([
      supabase.from('profiles').select('id, full_name, avatar_url, removed_at').eq('club_id', club).eq('role', 'athlete'),
      supabase.from('profiles').select('is_club_manager').eq('id', me ?? '').maybeSingle(),
    ]);
    // Who may remove anyone's message: the team admin only, mirroring
    // delete_message on the server. Not the botsjef — fines and moderation
    // are kept apart (2026-12-14).
    setCanModerate(!!(meRes.data as { is_club_manager: boolean } | null)?.is_club_manager);
    setMembers(new Map((data ?? []).map((p: { id: string; full_name: string | null; avatar_url: string | null; removed_at: string | null }) =>
      [p.id, { id: p.id, name: p.full_name ?? '—', avatarUrl: p.avatar_url,
        short: p.removed_at ? p.full_name ?? '—' : (p.full_name ?? '—').split(' ')[0],
        active: !p.removed_at }])));
  }, [club, me]);

  const loadHidden = useCallback(async () => {
    const [b, r] = await Promise.all([
      supabase.from('user_blocks').select('blocked_id'),
      supabase.from('content_reports').select('target_id').eq('kind', 'message'),
    ]);
    // A failed read keeps what is hidden hidden.
    if (b.data) setBlockedIds(new Set((b.data as { blocked_id: string }[]).map(x => x.blocked_id)));
    if (r.data) setReported(new Set((r.data as { target_id: string }[]).map(x => x.target_id)));
  }, []);

  const markRead = useCallback(() => {
    setUnread(0);
    supabase.rpc('mark_chat_read').then(() => {}, () => {});
  }, []);

  const loadUnread = useCallback(async () => {
    const [{ data }, reads] = await Promise.all([
      supabase.rpc('chat_unread'),
      supabase.from('chat_reads').select('muted').maybeSingle(),
    ]);
    // Looking at the chat right now: whatever arrived is read.
    if (activeRef.current) markRead();
    else if (typeof data === 'number') setUnread(data);
    if (reads.data) setMutedState(!!(reads.data as { muted: boolean }).muted);
  }, [markRead]);

  /** Mute stops chat notifications for you; the badge still counts. */
  const setMuted = useCallback(async (value: boolean) => {
    setMutedState(value);
    const { error } = await supabase.rpc('set_chat_muted', { p_muted: value });
    if (error) setMutedState(!value);
  }, []);


  // First load, and the live channel.
  useEffect(() => {
    if (!club) return;
    loadMembers();
    loadHidden();
    loadLatest();
    loadUnread();

    let channel: RealtimeChannel | null = null;
    let cancelled = false;
    (async () => {
      // A private topic is authorised with the user's token, not the anon key.
      await supabase.realtime.setAuth();
      if (cancelled) return;
      channel = supabase.channel(`chat:${club}`, { config: { private: true } })
        .on('broadcast', { event: 'message' }, ({ payload }) => {
          const m = fromRow(payload as Row);
          setMessages(prev => merge(prev, [m]));
          setPins(prev => withPin(prev, m));
          if (m.senderId !== me && (m.announcement || !blockedRef.current.has(m.senderId))) {
            if (activeRef.current) markRead();
            else setUnread(n => Math.min(99, n + 1));
            if (AppState.currentState === 'active' && (activeRef.current || !mutedRef.current)) feelIncoming();
          }
        })
        .on('broadcast', { event: 'update' }, ({ payload }) => {
          const m = fromRow(payload as Row);
          setPins(prev => withPin(prev, m));
          setMessages(prev => {
            // Older than what is loaded: adding it would leave a hole above it.
            const next = prev.some(x => x.clientId === m.clientId) ? merge(prev, [m]) : prev;
            return m.deleted ? emptyQuotes(next, m.id) : next;
          });
        })
        .on('broadcast', { event: 'pin' }, ({ payload }) => {
          const m = fromRow(payload as Row);
          setPins(prev => withPin(prev, m));
          setMessages(prev => prev.map(x => (x.id === m.id ? { ...x, pinnedAt: m.pinnedAt } : x)));
        })
        .on('broadcast', { event: 'reaction' }, ({ payload }) => {
          const x = payload as { message_id: string; profile_id: string; emoji: ChatReaction | null };
          setMessages(prev => prev.map(m => (m.id === x.message_id ? withReaction(m, x.profile_id, x.emoji) : m)));
        })
        // Not chat, but the team's one live channel: a vote, or a new or ended poll.
        .on('broadcast', { event: 'poll' }, pollsChangedElsewhere)
        .subscribe((status, err) => {
          if (__DEV__) console.log('[chat] channel', status, err?.message ?? '');
          // Back after a drop: fetch what went past while we were away.
          if (status === 'SUBSCRIBED') loadLatest();
        });
    })();

    const sub = AppState.addEventListener('change', s => {
      if (s === 'active') { loadLatest(); loadUnread(); loadMembers(); pollsChangedElsewhere(); }
    });
    return () => {
      cancelled = true;
      sub.remove();
      if (channel) supabase.removeChannel(channel);
    };
  }, [club, me, loadLatest, loadMembers, loadHidden, loadUnread, markRead]);

  // A notification for a message the live channel never brought: go and get it.
  // The notification itself is not shown while the app is open.
  useEffect(() => {
    const sub = Notifications.addNotificationReceivedListener(n => {
      const data = n.request.content.data;
      if (data?.kind !== 'message' && data?.kind !== 'announcement') return;
      setTimeout(() => {
        if (!messagesRef.current.some(m => m.id === data.message_id)) { loadLatest(); loadUnread(); }
      }, 1500);
    });
    return () => sub.remove();
  }, [loadLatest, loadUnread]);

  useEffect(() => { setChatOpen(isActive); return () => setChatOpen(false); }, [isActive]);

  // Opening the tab reads everything.
  useEffect(() => { if (isActive) markRead(); }, [isActive, markRead]);

  // Last session's latest page, so the chat opens on it.
  useEffect(() => {
    // The phone's temporary photo files don't outlive the session; cache the stored copy only.
    if (me && loaded) writeCache(me, 'chat', messages.filter(m => m.status === 'sent').slice(0, PAGE)
      .map(m => (m.image?.localUri ? {
        ...m, image: { ...m.image, localUri: undefined }, video: m.video && { ...m.video, localUri: undefined },
      } : m)));
  }, [messages, loaded, me]);

  useEffect(() => { if (me) writeCache(me, 'chat-pins', pins); }, [pins, me]);

  useEffect(() => {
    if (!me) return;
    writeCache(me, 'chat-blocked', [...blocked]);
    writeCache(me, 'chat-reported', [...reported]);
  }, [blocked, reported, me]);

  const loadOlder = useCallback(async () => {
    if (!club || !hasOlder) return;
    const oldest = [...messages].reverse().find(m => m.status === 'sent');
    if (!oldest) return;
    const { data, error } = await supabase.from('messages')
      .select(COLUMNS)
      .eq('club_id', club).lt('created_at', oldest.createdAt)
      .order('created_at', { ascending: false }).limit(PAGE);
    if (error) return;
    if ((data ?? []).length < PAGE) setHasOlder(false);
    setMessages(prev => merge(prev, (data as unknown as Row[]).map(fromRow)));
  }, [club, hasOlder, messages]);

  const post = useCallback(async (msg: ChatMessage) => {
    let image = msg.image;
    let video = msg.video;
    let error: unknown = null;
    let id: string | null = null;
    try {
      // A photo goes up first: shrink it here, upload, then send the message
      // that points at it. A retry starts again from the phone's own file.
      if (image && !image.path && image.localUri && club) {
        const ready = await preparePhoto(image.localUri, image.w, image.h);
        const path = await uploadPhoto(club, msg.clientId, ready.base64);
        image = { ...image, path, w: ready.width, h: ready.height };
        const done = image;
        setMessages(prev => prev.map(m => (m.clientId === msg.clientId ? { ...m, image: done } : m)));
      }
      if (video && !video.path && video.localUri && club) {
        video = { ...video, path: await uploadVideo(club, msg.clientId, video.localUri) };
        const done = video;
        setMessages(prev => prev.map(m => (m.clientId === msg.clientId ? { ...m, video: done } : m)));
      }
      ({ data: id, error } = await supabase.rpc('send_message', {
        p_body: msg.body ?? '', p_client_id: msg.clientId,
        p_image_path: image?.path ?? null, p_image_w: image?.w ?? null, p_image_h: image?.h ?? null,
        p_reply_to: msg.reply?.id ?? null, p_mentions: msg.mentions ?? [],
        ...(video ? { p_video_path: video.path, p_video_secs: video.secs } : {}),
      }));
    } catch (e) {
      error = e;
    }
    setMessages(prev => prev.map(m => m.clientId !== msg.clientId ? m
      : error ? { ...m, status: 'failed' } : m.status === 'sending' ? { ...m, id: id ?? m.id, status: 'sent' } : m));
  }, [club]);

  const send = useCallback((text: string, reply: Quoted | null = null) => {
    const body = text.trim();
    if (!body || !me) return;
    const clientId = uuid();
    const msg: ChatMessage = {
      id: clientId, clientId, senderId: me, body,
      createdAt: new Date().toISOString(), deleted: false, status: 'sending',
      reply, mentions: [...new Set(findMentions(body, members.values()).map(x => x.id))].filter(id => id !== me),
    };
    setMessages(prev => [msg, ...prev]);
    post(msg);
  }, [me, post, members]);

  /** Send a photo picked from the camera roll or camera. */
  const sendPhoto = useCallback((uri: string, w: number, h: number, reply: Quoted | null = null, video?: ChatMessage['video']) => {
    if (!me) return;
    const clientId = uuid();
    const msg: ChatMessage = {
      id: clientId, clientId, senderId: me, body: null,
      createdAt: new Date().toISOString(), deleted: false, status: 'sending',
      image: { path: null, localUri: uri, w, h }, video, reply,
    };
    setMessages(prev => [msg, ...prev]);
    post(msg);
  }, [me, post]);

  /** Send a video from the camera roll. Its still is made first, so the bubble has something to show. */
  const sendVideo = useCallback(async (uri: string, secs: number, reply: Quoted | null = null) => {
    const still = await videoStill(uri);
    sendPhoto(still.uri, still.w, still.h, reply, { path: null, localUri: uri, secs });
  }, [sendPhoto]);

  const retry = useCallback((clientId: string) => {
    const msg = messages.find(m => m.clientId === clientId);
    if (!msg) return;
    setMessages(prev => prev.map(m => (m.clientId === clientId ? { ...m, status: 'sending' } : m)));
    post({ ...msg, status: 'sending' });
  }, [messages, post]);

  const remove = useCallback(async (id: string) => {
    const { error } = await supabase.rpc('delete_message', { p_id: id });
    if (!error) setMessages(prev => emptyQuotes(
      prev.map(m => (m.id === id ? { ...m, body: null, image: undefined, video: undefined, deleted: true } : m)), id));
    if (!error) setPins(prev => prev.filter(p => p.id !== id));
    return error?.message ?? null;
  }, []);

  /** Put a message at the top of the chat, or take it down. Team admins only. */
  const pin = useCallback(async (id: string, value: boolean) => {
    const { error } = await supabase.rpc('set_message_pinned', { p_id: id, p_pinned: value });
    if (error) return error.message;
    const pinnedAt = value ? new Date().toISOString() : null;
    const m = messagesRef.current.find(x => x.id === id);
    setPins(prev => (m ? withPin(prev, { ...m, pinnedAt }) : value ? prev : prev.filter(p => p.id !== id)));
    setMessages(prev => prev.map(x => (x.id === id ? { ...x, pinnedAt } : x)));
    return null;
  }, []);

  /** Tap an emoji: set it, swap to it, or take it back if it was already yours. */
  const react = useCallback(async (id: string, emoji: ChatReaction) => {
    if (!me) return;
    const before = messagesRef.current.find(m => m.id === id)?.reactions?.[me] ?? null;
    const after = before === emoji ? null : emoji;
    const put = (value: ChatReaction | null) =>
      setMessages(prev => prev.map(m => (m.id === id ? withReaction(m, me, value) : m)));
    put(after);
    const { error } = await supabase.rpc('set_message_reaction', { p_message_id: id, p_emoji: after });
    if (error) put(before);
  }, [me]);

  /** Tell the team admin (and us) about a message. It leaves this phone at once. */
  const report = useCallback(async (id: string) => {
    const { error } = await supabase.rpc('report_content', { p_kind: 'message', p_id: id });
    if (!error) setReported(prev => new Set(prev).add(id));
    return error?.message ?? null;
  }, []);

  const setBlocked = useCallback(async (personId: string, value: boolean) => {
    const { error } = await supabase.rpc('set_blocked', { p_profile_id: personId, p_blocked: value });
    if (error) return error.message;
    setBlockedIds(prev => {
      const next = new Set(prev);
      if (value) next.add(personId); else next.delete(personId);
      return next;
    });
    notifyPollsChanged(); // their polls go, or come back, too
    return null;
  }, []);

  const shown = useCallback(
    (m: ChatMessage) => (m.announcement || !blocked.has(m.senderId)) && !reported.has(m.id),
    [blocked, reported],
  );
  const visible = useMemo(() => messages.filter(shown), [messages, shown]);
  const visiblePins = useMemo(() => pins.filter(shown), [pins, shown]);

  return { messages: visible, pins: visiblePins, pin, blocked, reported, report, setBlocked, members, loaded, hasOlder, unread, muted, setMuted, canModerate, reloadMembers: loadMembers, send, sendPhoto, sendVideo, retry, remove, react, loadOlder, me };
}

export type Chat = ReturnType<typeof useChat>;
