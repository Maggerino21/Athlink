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
 * One instance lives in HomeScreen (it also feeds the tab badge) and is handed
 * to ChatSection, so the subscription survives switching tabs.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState } from 'react-native';
import type { RealtimeChannel } from '@supabase/supabase-js';
import { useAuth } from '../../context/AuthContext';
import { supabase } from '../../lib/supabase';
import { readCache, writeCache } from '../../utils/cache';
import { notifyPollsChanged } from './usePolls';
import { preparePhoto, primePhotoUrls, uploadPhoto } from './chatImages';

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
}

export interface Member {
  id: string; name: string; avatarUrl: string | null;
  /** What the thread calls them: a first name, or "Former player" in full. */
  short: string;
}

const PAGE = 50;

type Row = {
  id: string; client_id: string; sender_id: string; body: string | null;
  created_at: string; deleted_at: string | null;
  image_path?: string | null; image_w?: number | null; image_h?: number | null;
};

const COLUMNS = 'id, client_id, sender_id, body, created_at, deleted_at, image_path, image_w, image_h';

const fromRow = (r: Row): ChatMessage => ({
  id: r.id, clientId: r.client_id, senderId: r.sender_id, body: r.body,
  createdAt: r.created_at, deleted: !!r.deleted_at, status: 'sent',
  image: r.image_path ? { path: r.image_path, w: r.image_w ?? 1, h: r.image_h ?? 1 } : undefined,
});

/** RFC 4122 v4 from Math.random — unique enough to tell a phone's sends apart. */
function uuid(): string {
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
    byClient.set(m.clientId, prev?.image?.localUri && m.image
      ? { ...m, image: { ...m.image, localUri: prev.image.localUri } }
      : m);
  }
  return [...byClient.values()].sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
}

export function useChat(isActive: boolean) {
  const { profile } = useAuth();
  const club = profile?.club_id ?? null;
  const me = profile?.id ?? null;

  const [messages, setMessages] = useState<ChatMessage[]>(
    () => (me && readCache<ChatMessage[]>(me, 'chat')) || [],
  );
  const [members, setMembers] = useState<Map<string, Member>>(new Map());
  const [loaded, setLoaded] = useState(messages.length > 0);
  const [hasOlder, setHasOlder] = useState(true);
  const [unread, setUnread] = useState(0);
  const [muted, setMutedState] = useState(false);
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
    setLoaded(true);
    if (error) return; // keep what is on screen
    setMessages(prev => merge(prev, (data as Row[]).map(fromRow)));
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
        short: p.removed_at ? p.full_name ?? '—' : (p.full_name ?? '—').split(' ')[0] }])));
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
          if (m.senderId !== me && !blockedRef.current.has(m.senderId)) {
            if (activeRef.current) markRead();
            else setUnread(n => Math.min(99, n + 1));
          }
        })
        .on('broadcast', { event: 'update' }, ({ payload }) => {
          setMessages(prev => merge(prev, [fromRow(payload as Row)]));
        })
        .subscribe((status, err) => {
          if (__DEV__) console.log('[chat] channel', status, err?.message ?? '');
          // Back after a drop: fetch what went past while we were away.
          if (status === 'SUBSCRIBED') loadLatest();
        });
    })();

    const sub = AppState.addEventListener('change', s => {
      if (s === 'active') { loadLatest(); loadUnread(); loadMembers(); }
    });
    return () => {
      cancelled = true;
      sub.remove();
      if (channel) supabase.removeChannel(channel);
    };
  }, [club, me, loadLatest, loadMembers, loadHidden, loadUnread, markRead]);

  // Opening the tab reads everything.
  useEffect(() => { if (isActive) markRead(); }, [isActive, markRead]);

  // Last session's latest page, so the chat opens on it.
  useEffect(() => {
    // The phone's temporary photo files don't outlive the session; cache the stored copy only.
    if (me && loaded) writeCache(me, 'chat', messages.filter(m => m.status === 'sent').slice(0, PAGE)
      .map(m => (m.image?.localUri ? { ...m, image: { ...m.image, localUri: undefined } } : m)));
  }, [messages, loaded, me]);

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
    setMessages(prev => merge(prev, (data as Row[]).map(fromRow)));
  }, [club, hasOlder, messages]);

  const post = useCallback(async (msg: ChatMessage) => {
    let image = msg.image;
    let error: unknown = null;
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
      ({ error } = await supabase.rpc('send_message', {
        p_body: msg.body ?? '', p_client_id: msg.clientId,
        p_image_path: image?.path ?? null, p_image_w: image?.w ?? null, p_image_h: image?.h ?? null,
      }));
    } catch (e) {
      error = e;
    }
    setMessages(prev => prev.map(m => m.clientId !== msg.clientId ? m
      : error ? { ...m, status: 'failed' } : m.status === 'sending' ? { ...m, status: 'sent' } : m));
  }, [club]);

  const send = useCallback((text: string) => {
    const body = text.trim();
    if (!body || !me) return;
    const clientId = uuid();
    const msg: ChatMessage = {
      id: clientId, clientId, senderId: me, body,
      createdAt: new Date().toISOString(), deleted: false, status: 'sending',
    };
    setMessages(prev => [msg, ...prev]);
    post(msg);
  }, [me, post]);

  /** Send a photo picked from the camera roll or camera. */
  const sendPhoto = useCallback((uri: string, w: number, h: number) => {
    if (!me) return;
    const clientId = uuid();
    const msg: ChatMessage = {
      id: clientId, clientId, senderId: me, body: null,
      createdAt: new Date().toISOString(), deleted: false, status: 'sending',
      image: { path: null, localUri: uri, w, h },
    };
    setMessages(prev => [msg, ...prev]);
    post(msg);
  }, [me, post]);

  const retry = useCallback((clientId: string) => {
    const msg = messages.find(m => m.clientId === clientId);
    if (!msg) return;
    setMessages(prev => prev.map(m => (m.clientId === clientId ? { ...m, status: 'sending' } : m)));
    post({ ...msg, status: 'sending' });
  }, [messages, post]);

  const remove = useCallback(async (id: string) => {
    const { error } = await supabase.rpc('delete_message', { p_id: id });
    if (!error) setMessages(prev => prev.map(m => (m.id === id ? { ...m, body: null, image: undefined, deleted: true } : m)));
    return error?.message ?? null;
  }, []);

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

  const visible = useMemo(
    () => messages.filter(m => !blocked.has(m.senderId) && !reported.has(m.id)),
    [messages, blocked, reported],
  );

  return { messages: visible, blocked, report, setBlocked, members, loaded, hasOlder, unread, muted, setMuted, canModerate, reloadMembers: loadMembers, send, sendPhoto, retry, remove, loadOlder, me };
}

export type Chat = ReturnType<typeof useChat>;
