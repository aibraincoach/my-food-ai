import 'server-only';
import {AsyncLocalStorage} from 'node:async_hooks';
import type {SupabaseClient} from '@supabase/supabase-js';
import {ioError} from '@/lib/worker/errors';
import {photoInputDigest} from './screened-photo';
import {readPhotoSafety} from './photo-safety';

type Snapshot = {media_id: string; generation: string; path: string; needsScreen: boolean};
type Scope = {admin: SupabaseClient; postId: string; jobId: string; snapshots: Snapshot[]; loaded: Map<string,string>; attempted: Set<string>; answers?: unknown[]};
const screening = new AsyncLocalStorage<Scope>();

/** Capture generation before any photo load in this claimed job. An absent
 * historical screening row is not backfilled by an unrelated worker read. */
export async function withPhotoScreening<T>(admin: SupabaseClient, job: {id: string;post_id: string|null}, run: () => Promise<T>): Promise<T> {
  if (!job.post_id) return run();
  const {data,error,status} = await admin.from('post_photo_screens')
    .select('media_id,generation,verdict,released,source_sha256,post_media!inner(storage_path)').eq('post_id',job.post_id).limit(33);
  if (error) throw ioError('Photo screening snapshot could not be read.',error,status);
  if ((data?.length ?? 0)>32) throw Error('Photo screening snapshot exceeds photo limit');
  const snapshots: Snapshot[] = (data ?? []).map(row => {
    const media = row.post_media as unknown as {storage_path?: unknown};
    if (typeof row.media_id!=='string' || typeof row.generation!=='string' || typeof media?.storage_path!=='string') throw Error('Invalid photo screening snapshot');
    return {media_id:row.media_id,generation:row.generation,path:media.storage_path,
      needsScreen:!row.released&&(row.verdict==='pending'||row.verdict==='unknown'||!row.source_sha256)};
  });
  return screening.run({admin,postId:job.post_id,jobId:job.id,snapshots,loaded:new Map(),attempted:new Set()},run);
}

/** A completed nutrition shortcut cannot certify pending photo bytes. Flagged
 * decisions remain owner holds; an unknown answer is not retried in this job. */
export function remainingScreenPhotos(): {postId: string; paths: string[]} | null {
  const scope=screening.getStore();
  if (!scope) return null;
  return {postId:scope.postId,paths:[...new Set(scope.snapshots.filter(row=>row.needsScreen&&!scope.attempted.has(row.media_id)).map(row=>row.path))]};
}

/** Blob bytes are immutable. Match a model's actual encoded input digest to
 * the path loaded under the earlier generation; never certify a later reread. */
export async function noteLoadedScreenPhoto(path: string, blob: Blob): Promise<void> {
  const scope=screening.getStore();
  if (!scope?.snapshots.some(row=>row.path===path)) return;
  scope.loaded.set(path,photoInputDigest(new Uint8Array(await blob.arrayBuffer())));
}

export async function recordScreenedPhotoInputs(inputDigests: readonly string[], verdict: unknown): Promise<void> {
  const scope=screening.getStore();
  if (!scope || !inputDigests.length) return;
  const inputs=new Set(inputDigests);
  const expected=scope.snapshots.flatMap(row=>{
    const sha256=scope.loaded.get(row.path);
    return sha256 && inputs.has(sha256) ? [{media_id:row.media_id,generation:row.generation,sha256}] : [];
  });
  // Every model answer reaches the backfill breaker, even one whose input
  // bytes match no chosen row (that photo is then counted as failed).
  scope.answers?.push(verdict);
  if (!expected.length) return; // Unseen/new attachments keep their pending hold.
  // Identical input bytes can match several media rows, even across photo
  // batches. Preserve the RPC's eight-evidence bound for each fenced write.
  for(let offset=0;offset<expected.length;offset+=8){
    const batch=expected.slice(offset,offset+8);
    const {data,error,status}=await scope.admin.rpc('record_photo_screen',{
      p_post:scope.postId,p_job:scope.jobId,p_expected:batch,p_verdict:readPhotoSafety(verdict),
    });
    if (error) throw ioError('Photo screening decision could not be saved.',error,status);
    if (data!==true) throw ioError('Photo changed during screening.',undefined,503);
    for (const row of batch) scope.attempted.add(row.media_id);
  }
}

/** The #1689 backfill screens chosen photos of one meal under its own job.
 * Every chosen row needs a verdict; the record RPC accepts only backfill rows. */
export async function withBackfillScreening(admin: SupabaseClient, jobId: string, postId: string,
  rows: readonly {media_id: string; generation: string; path: string}[], run: () => Promise<void>): Promise<{answers: unknown[]}> {
  const snapshots=rows.map(row=>({media_id:row.media_id,generation:row.generation,path:row.path,needsScreen:true}));
  const answers: unknown[]=[];
  await screening.run({admin,postId,jobId,snapshots,loaded:new Map(),attempted:new Set(),answers},run);
  // The model's raw answers, before readPhotoSafety: the backfill's breaker
  // tells a model's 'unknown' from an unreadable answer coerced to it.
  return {answers};
}
