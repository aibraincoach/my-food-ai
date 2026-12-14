import {abortSignals} from '@/lib/cancellation';
import {isDualMediaWriteFailure} from '@/lib/media/store/dual-write';
import type {SupabaseClient} from '@supabase/supabase-js';
import {serviceMediaStore,streamingUserMediaStore} from '@/lib/media/store/supabase-server';
import {serviceWriteMediaStore,userWriteMediaStore} from '@/lib/media/store/write-server';
import {MAX_ORIGINAL_PHOTO_BYTES,mediaTransferDeadlineMs} from '@/lib/media/photo-limits';
import type {MediaPrincipal, MediaStore} from '@/lib/media/store/types';
import {withR2Reads} from '@/lib/media/store/read-server';
import {MAX_ORIGINAL_SOURCE_BYTES, readFeedSource, resizeSharpPhoto, reserveFeedPhoto, waitForFeedPhoto} from './feed-photo';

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
export async function storedSharpPhoto(db: SupabaseClient, original: string, width: number, headers: Readonly<{apikey: string; Authorization: string}>, signal: AbortSignal, principal: MediaPrincipal, screening?: ScreenedPhotoIdentity, background?:{defer(task:()=>Promise<void>):void;client(signal:AbortSignal):SupabaseClient|Promise<SupabaseClient>}): Promise<Buffer> {
  const path = storedPhotoPath(original, width);
  const context = {origin: process.env.NEXT_PUBLIC_SUPABASE_URL!, headers, request: fetch};
  const store = principal.kind === 'service' ? serviceMediaStore(db, context) : streamingUserMediaStore(db, principal.userId, context);
  const served = await withR2Reads(store);
  const reader: MediaStore['get'] = (object, options) => served.get(object, options);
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
  const immediate = reserveFeedPhoto();
  const release = immediate ?? await waitForFeedPhoto(signal);
  try {
    signal.throwIfAborted();
    // Recheck only after a queue wait. An immediate slot just saw the miss;
    // any later concurrent writer is still protected by create-only writes.
    if(!immediate){const winner=await copy();if(winner)return winner;}
    const source = await readFeedSource(await read(original, MAX_ORIGINAL_SOURCE_BYTES), MAX_ORIGINAL_SOURCE_BYTES);
    const output = await resizeSharpPhoto(source, width);
    signal.throwIfAborted();
    const persist=async()=>{
      // The response's auth client/deadline may already be aborted in after().
      const workSignal=background?abortSignals.timeout(mediaTransferDeadlineMs(output.length)):signal;
      const writerDb=background?await background.client(workSignal):db;
      if(background){
        const reference=await writerDb.from('post_media').select('id').eq('storage_path',original).limit(1).abortSignal(workSignal).maybeSingle();
        if(reference.error)throw reference.error;
        if(!reference.data)return; // Removal won the race before the task began.
      }
      const writer=principal.kind==='service'?await serviceWriteMediaStore(writerDb):await userWriteMediaStore(writerDb,principal.userId);
      const {error}=await writer.put(path,output,{contentType:'image/webp',cacheControl:'31536000',upsert:false});
      if(error){
        if(error.kind==='exists'&&!isDualMediaWriteFailure(error)){
          let winnerReader=served;
          if(background){
            const auth=principal.kind==='user'?await writerDb.auth.getSession():null;
            if(principal.kind==='user'&&auth&&(!auth.data.session||auth.data.session.user.id!==principal.userId))throw Error('Photo writer session changed');
            const currentHeaders=auth?{...headers,Authorization:'Bearer '+auth.data.session!.access_token}:headers;
            const context={origin:process.env.NEXT_PUBLIC_SUPABASE_URL!,headers:currentHeaders,request:fetch};
            winnerReader=await withR2Reads(principal.kind==='service'?serviceMediaStore(writerDb,context):streamingUserMediaStore(writerDb,principal.userId,context));
          }
          const persisted=await winnerReader.get(path,{maxBytes:MAX_ORIGINAL_PHOTO_BYTES,signal:workSignal});
          if(persisted.error)throw persisted.error;
          const winner=await readStored(persisted.data);
          if(!winner.equals(output))throw Error('Immutable photo copy bytes differ');
        }else throw error;
      }
      workSignal.throwIfAborted();
    };
    // Rendering is complete; cache persistence never gates the first image.
    // Every stored copy still passes the writer's full SHA/size verification.
    if(background)background.defer(async()=>{try{await persist();}catch(error){
      const failure=error as {kind?:unknown;side?:unknown};
      console.error('Generated photo variant could not be persisted.',{width,
        kind:['missing','exists','denied','failed'].includes(String(failure?.kind))?failure.kind:'failed',
        side:['primary','mirror'].includes(String(failure?.side))?failure.side:'unknown'});
    }});
    else await persist();
    return output;
  } finally {release();}
}
