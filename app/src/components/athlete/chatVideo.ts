/**
 * Chat videos: picking a short one, making its still, uploading.
 *
 * **Not every installed app can do this.** Playing video needs a native part
 * (expo-video) that App Store version 1.1.0 was built without, while this code
 * reaches those phones as an update. So nothing here may import expo-video, or
 * expo-file-system, at the top of a file: ask `canVideo` first, then require it.
 */
import { requireOptionalNativeModule } from 'expo';
import * as ImagePicker from 'expo-image-picker';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { supabase } from '../../lib/supabase';

export const canVideo = !!requireOptionalNativeModule('ExpoVideo');

const BUCKET = 'chat-videos';
/** Longer ones have to be trimmed first. */
export const VIDEO_MAX_S = 30;

export interface PickedVideo { uri: string; secs: number }

/** What a picked video is saved as. 960×540: about 10 MB for 30 s, 20 at most. */
export const VIDEO_PRESET = ImagePicker.VideoExportPreset.H264_960x540;

export const asVideo = (a: ImagePicker.ImagePickerAsset): PickedVideo =>
  ({ uri: a.uri, secs: Math.max(1, Math.round((a.duration ?? 0) / 1000)) });

/**
 * The camera roll with Apple's trimmer, for a video that is too long. Not the
 * way in for every video: `allowsEditing` gets iOS's old picker, which takes
 * twice as long to open as the one for photos (4 s against 2, cold).
 */
export async function trimVideo(): Promise<PickedVideo | null> {
  const res = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ['videos'],
    allowsEditing: true,
    videoMaxDuration: VIDEO_MAX_S,
    videoExportPreset: VIDEO_PRESET,
  });
  const a = res.canceled ? null : res.assets?.[0];
  return a ? asVideo(a) : null;
}

/** The first picture of the video, as a file. It is what the thread shows. */
export async function videoStill(uri: string): Promise<{ uri: string; w: number; h: number }> {
  const { createVideoPlayer } = require('expo-video') as typeof import('expo-video');
  const player = createVideoPlayer(uri);
  try {
    if (player.status !== 'readyToPlay') {
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('The video could not be read')), 10_000);
        const sub = player.addListener('statusChange', ({ status, error }) => {
          if (status !== 'readyToPlay' && status !== 'error') return;
          clearTimeout(timer);
          sub.remove();
          if (status === 'error') reject(new Error(error?.message ?? 'The video could not be read'));
          else resolve();
        });
      });
    }
    const [still] = await player.generateThumbnailsAsync(0);
    const ref = await ImageManipulator.manipulate(still).renderAsync();
    const out = await ref.saveAsync({ compress: 0.8, format: SaveFormat.JPEG });
    return { uri: out.uri, w: out.width, h: out.height };
  } finally {
    player.release();
  }
}

/** Upload to `{club}/{clientId}.mov`. As with photos, a retry finds it there. */
export async function uploadVideo(club: string, clientId: string, uri: string): Promise<string> {
  const { File } = require('expo-file-system') as typeof import('expo-file-system');
  const mov = /\.(mov|qt)$/i.test(uri);
  const path = `${club}/${clientId}.${mov ? 'mov' : 'mp4'}`;
  const { error } = await supabase.storage.from(BUCKET)
    .upload(path, await new File(uri).bytes(), { contentType: mov ? 'video/quicktime' : 'video/mp4', upsert: false });
  if (error && !/exists|duplicate/i.test(error.message)) throw error;
  return path;
}

/** 7 → "0:07" */
export const videoLength = (secs: number): string => `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`;
