import type {SupabaseClient} from '@supabase/supabase-js';
import {MAX_ORIGINAL_SOURCE_BYTES, readFeedSource, resizeSharpPhoto, waitForFeedPhoto} from './feed-photo';

import {storedPhotoPath} from './stored-photo-paths';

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
  const bytes = await readBounded(response, 600_000);
  if (bytes.toString('ascii', 0, 4) !== 'RIFF' || bytes.toString('ascii', 8, 12) !== 'WEBP') throw Error('Expected WebP');
  return bytes;
}
// Called only after the route's existing ownership/secret/deleted checks.
// Only a missing derivative may read the original; errors never become misses.
export async function storedSharpPhoto(db: SupabaseClient, original: string, width: number, headers: Readonly<{apikey: string; Authorization: string}>, signal: AbortSignal): Promise<Buffer> {
  const path = storedPhotoPath(original, width);
  const base = new URL(process.env.NEXT_PUBLIC_SUPABASE_URL!);
  const read = (object: string) => fetch(new URL(`/storage/v1/object/authenticated/media/${object.split('/').map(encodeURIComponent).join('/')}`, base.origin), {
    headers, signal, cache: 'no-store', redirect: 'error',
  });
  const copy = async (): Promise<Buffer | null> => {
    const cached = await read(path);
    if (cached.status === 400) {
      // Only Storage's explicit wrapped404 is a miss, never auth/policy errors.
      const failure = JSON.parse((await readBounded(cached,4096)).toString('utf8')) as {statusCode?:string|number};
      if (String(failure.statusCode)!=='404') throw Error('Stored photo unavailable');
    } else if (cached.status !== 404) return readStored(cached);
    else await cached.body?.cancel();
    return null;
  };
  // Stored bytes cost no transform slot. Only a verified miss enters the queue.
  const cached = await copy();if(cached) return cached;
  const release = await waitForFeedPhoto(signal);
  try {
    signal.throwIfAborted();
    // A predecessor may have persisted this same immutable copy while we waited.
    const winner = await copy();if(winner) return winner;
    const source = await readFeedSource(await read(original), MAX_ORIGINAL_SOURCE_BYTES);
    const output = await resizeSharpPhoto(source, width);
    signal.throwIfAborted();
    const {error} = await db.storage.from('media').upload(path, output, {contentType: 'image/webp', cacheControl: '31536000', upsert: false});
    if (error) {
      // Concurrent first readers may both render; only one may create the object.
      // Serve the winner's bytes instead of replacing an immutable stored copy.
      if (String((error as {statusCode?: string | number}).statusCode) === '409') return readStored(await read(path));
      throw error;
    }
    signal.throwIfAborted();
    return output;
  } finally {release();}
}
