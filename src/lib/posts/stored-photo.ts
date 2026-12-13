import {isDualMediaWriteFailure} from '@/lib/media/store/dual-write';
import type {SupabaseClient} from '@supabase/supabase-js';
import {serviceMediaStore,streamingUserMediaStore} from '@/lib/media/store/supabase-server';
import {serviceWriteMediaStore,userWriteMediaStore} from '@/lib/media/store/write-server';
import {MAX_ORIGINAL_PHOTO_BYTES} from '@/lib/media/photo-limits';
import type {MediaPrincipal} from '@/lib/media/store/types';
import {MAX_ORIGINAL_SOURCE_BYTES, readFeedSource, resizeSharpPhoto, waitForFeedPhoto} from './feed-photo';

import {storedPhotoPath} from './stored-photo-paths';
import {screenedPhotoSource, type ScreenedPhotoIdentity} from '@/lib/moderation/screened-photo';

async function readBounded(response: Response, limit: number): Promise<Buffer> {
  if (!response.body) throw Error('Stored photo unavailable');
  if (Number(response.headers.get('content-length')) > limit) { await response.body.cancel(); throw Error('Stored photo too large'); }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = []; let length = 0;
  try {
    for (;;) {
      const {done, value} = await reader.read(); if (done) break;
      length += value.byteLength; if (length > limit) throw Error('Stored photo too large');
      chunks.push(value);
    }
  } catch (error) { await reader.cancel().catch(() => {}); throw error; }
  return Buffer.concat(chunks);
}
async function readStored(response: Response): Promise<Buffer> {
  if (!response.ok) { await response.body?.cancel(); throw Error('Stored photo unavailable'); }
  const bytes = await readBounded(response, MAX_ORIGINAL_PHOTO_BYTES);
  if (bytes.toString('ascii', 0, 4) !== 'RIFF' || bytes.toString('ascii', 8, 12) !== 'WEBP') throw Error('Expected WebP');
  return bytes;
}
// Called only after the route's existing ownership/secret/deleted checks.
// Only a missing derivative may read the original; errors never become misses.
export async function storedSharpPhoto(db: SupabaseClient, original: string, width: number, headers: Readonly<{apikey: string; Authorization: string}>, signal: AbortSignal, principal: MediaPrincipal, screening?: ScreenedPhotoIdentity): Promise<Buffer> {
  const path = storedPhotoPath(original, width);
  const context = {origin: process.env.NEXT_PUBLIC_SUPABASE_URL!, headers, request: fetch};
  const store = principal.kind === 'service' ? serviceMediaStore(db, context) : streamingUserMediaStore(db, principal.userId, context);
  const mode = process.env.MEDIA_READ_MODE ?? 'supabase';
  if (mode !== 'supabase' && mode !== 'r2') throw Error('Invalid media read mode');
  const reader = mode === 'r2'
    ? await (await import('@/lib/media/store/read-server')).authorizedR2Read(db, store, signal)
    : store.get;
  const read = async (object: string, maxBytes = MAX_ORIGINAL_PHOTO_BYTES) => {
    const result = await reader(object, {maxBytes, signal});
    if (result.error) throw result.error;
    return result.data;
  };
  if (screening) {
    // Existing path-based derivatives are not evidence of the screened input.
    // Neither read nor write them here: even a digest in their key would not
    // certify bytes replaced at that key. Encode this exact checked buffer.
    const release = await waitForFeedPhoto(signal);
    try {
      signal.throwIfAborted();
      const source = screenedPhotoSource(await readFeedSource(await read(original, MAX_ORIGINAL_SOURCE_BYTES), MAX_ORIGINAL_SOURCE_BYTES), screening);
      const output = await resizeSharpPhoto(source, width);
      signal.throwIfAborted();
      return output;
    } finally { release(); }
  }
  const copy = async (): Promise<Buffer | null> => {
    const cached = await reader(path, {maxBytes: MAX_ORIGINAL_PHOTO_BYTES, signal});
    if (cached.error?.kind === 'missing') return null;
    if (cached.error) throw cached.error;
    return readStored(cached.data);
  };
  // Stored bytes cost no transform slot. Only a verified miss enters the queue.
  const cached = await copy();if(cached) return cached;
  const release = await waitForFeedPhoto(signal);
  try {
    signal.throwIfAborted();
    // A predecessor may have persisted this same immutable copy while we waited.
    const winner = await copy();if(winner) return winner;
    const source = await readFeedSource(await read(original, MAX_ORIGINAL_SOURCE_BYTES), MAX_ORIGINAL_SOURCE_BYTES);
    const output = await resizeSharpPhoto(source, width);
    signal.throwIfAborted();
    const writer=principal.kind==='service'?await serviceWriteMediaStore(db):await userWriteMediaStore(db,principal.userId);
    const {error} = await writer.put(path, output, {contentType: 'image/webp', cacheControl: '31536000', upsert: false});
    if (error) {
      // Concurrent first readers may both render; only one may create the object.
      // Serve the winner's bytes instead of replacing an immutable stored copy.
      if (error.kind === 'exists'&&!isDualMediaWriteFailure(error)) {const persisted=await store.get(path,{maxBytes:MAX_ORIGINAL_PHOTO_BYTES,signal});if(persisted.error)throw persisted.error;const winner=await readStored(persisted.data);if(!winner.equals(output))throw Error('Immutable photo copy bytes differ');return winner;}
      throw error;
    }
    signal.throwIfAborted();
    return output;
  } finally {release();}
}
