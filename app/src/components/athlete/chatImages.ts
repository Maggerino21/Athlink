/**
 * Chat photos: shrinking before upload, uploading, and turning a stored path
 * into a URL the phone can draw.
 *
 * The `chat-images` bucket is private, so a photo is shown through a signed
 * URL. Each path is signed once (valid a week) and remembered in memory and in
 * the per-user cache, so the same URL comes back on the next launch and the
 * image loader's own HTTP cache can serve it without downloading again.
 */
import { useEffect, useState } from 'react';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { supabase } from '../../lib/supabase';
import { readCache, writeCache } from '../../utils/cache';

const BUCKET = 'chat-images';
/** Longest side after shrinking. Sharp on a phone, ~200–400 KB as JPEG. */
const MAX_SIDE = 1600;
const QUALITY = 0.7;
const SIGN_FOR_S = 7 * 24 * 3600;
/** Re-sign a day before the URL runs out. */
const RESIGN_MARGIN_MS = 24 * 3600 * 1000;

export interface Prepared { base64: string; uri: string; width: number; height: number }

/** Shrink and re-encode a picked photo on the phone. Never upload the original. */
export async function preparePhoto(uri: string, width: number, height: number): Promise<Prepared> {
  const ctx = ImageManipulator.manipulate(uri);
  if (Math.max(width, height) > MAX_SIDE) {
    ctx.resize(width >= height ? { width: MAX_SIDE } : { height: MAX_SIDE });
  }
  const ref = await ctx.renderAsync();
  const out = await ref.saveAsync({ compress: QUALITY, format: SaveFormat.JPEG, base64: true });
  return { base64: out.base64 ?? '', uri: out.uri, width: out.width, height: out.height };
}

function toBytes(base64: string): Uint8Array {
  const bin = atob(base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

/**
 * Upload to `{club}/{clientId}.jpg`. The name is the message's client id, so a
 * retry after a lost answer finds the file already there and carries on.
 */
export async function uploadPhoto(club: string, clientId: string, base64: string): Promise<string> {
  const path = `${club}/${clientId}.jpg`;
  const { error } = await supabase.storage.from(BUCKET)
    .upload(path, toBytes(base64), { contentType: 'image/jpeg', upsert: false });
  if (error && !/exists|duplicate/i.test(error.message)) throw error;
  return path;
}

// ── Signed URLs ───────────────────────────────────────────────────────────────

type Signed = { url: string; exp: number };
const urls = new Map<string, Signed>();
const pending = new Map<string, Promise<string | null>>();
let owner: string | null = null;

/** Load the remembered URLs for this user (called once the user is known). */
export function primePhotoUrls(userId: string) {
  if (owner === userId) return;
  owner = userId;
  urls.clear();
  const saved = readCache<Record<string, Signed>>(userId, 'chatPhotoUrls') ?? {};
  for (const [k, v] of Object.entries(saved)) if (v.exp - RESIGN_MARGIN_MS > Date.now()) urls.set(k, v);
}

let saveTimer: ReturnType<typeof setTimeout> | undefined;
function persist() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    if (owner) writeCache(owner, 'chatPhotoUrls', Object.fromEntries(urls));
  }, 500);
}

function cached(path: string): string | null {
  const s = urls.get(path);
  return s && s.exp - RESIGN_MARGIN_MS > Date.now() ? s.url : null;
}

async function sign(path: string, bucket: string = BUCKET): Promise<string | null> {
  const hit = cached(path);
  if (hit) return hit;
  let p = pending.get(path);
  if (!p) {
    p = supabase.storage.from(bucket).createSignedUrl(path, SIGN_FOR_S).then(({ data }) => {
      pending.delete(path);
      if (!data?.signedUrl) return null;
      urls.set(path, { url: data.signedUrl, exp: Date.now() + SIGN_FOR_S * 1000 });
      persist();
      return data.signedUrl;
    }, () => { pending.delete(path); return null; });
    pending.set(path, p);
  }
  return p;
}

/** Where a stored chat video plays from. Remembered like the photos' URLs, so watching it again finds the phone's copy. */
export const videoUrl = (path: string): Promise<string | null> => sign(path, 'chat-videos');

/** The URL to draw a stored photo with; null until it is known. */
export function usePhotoUrl(path: string | null | undefined): string | null {
  const [url, setUrl] = useState<string | null>(() => (path ? cached(path) : null));
  useEffect(() => {
    if (!path) { setUrl(null); return; }
    let live = true;
    const hit = cached(path);
    if (hit) { setUrl(hit); return; }
    sign(path).then(u => { if (live) setUrl(u); });
    return () => { live = false; };
  }, [path]);
  return url;
}
