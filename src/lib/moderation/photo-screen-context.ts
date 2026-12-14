import 'server-only';
import {AsyncLocalStorage} from 'node:async_hooks';
import type {SupabaseClient} from '@supabase/supabase-js';
import {ioError} from '@/lib/worker/errors';
import {photoInputDigest} from './screened-photo';
import {readPhotoSafety} from './photo-safety';

export type RecoveryPhoto = {media_id: string; generation: string; sha256: string};
type Snapshot = {media_id: string; generation: string; path: string; needsScreen: boolean; recordedSha: string|null; expectedSha?: string};
type Scope = {admin: SupabaseClient; postId: string; jobId: string; snapshots: Snapshot[]; loaded: Map<string,string>; attempted: Set<string>};
const screening = new AsyncLocalStorage<Scope>();

/** Capture generation before any photo load in this claimed job. An absent
 * historical screening row is not backfilled by an unrelated worker read. */
export async function withPhotoScreening<T>(admin: SupabaseClient, job: {id: string;post_id: string|null}, run: () => Promise<T>, recovery?: RecoveryPhoto[]): Promise<T> {
  if (!job.post_id) return run();
  const {data,error,status} = await admin.from('post_photo_screens')
    .select('media_id,generation,verdict,released,source_sha256,post_media!inner(storage_path)').eq('post_id',job.post_id).limit(33);
  if (error) throw ioError('Photo screening snapshot could not be read.',error,status);
  if ((data?.length ?? 0)>32) throw Error('Photo screening snapshot exceeds photo limit');
  const snapshots: Snapshot[] = (data ?? []).map(row => {
    const media = row.post_media as unknown as {storage_path?: unknown};
    if (typeof row.media_id!=='string' || typeof row.generation!=='string' || typeof media?.storage_path!=='string') throw Error('Invalid photo screening snapshot');
    return {media_id:row.media_id,generation:row.generation,path:media.storage_path,recordedSha:row.source_sha256??null,
      needsScreen:!row.released&&(row.verdict==='pending'||row.verdict==='unknown'||!row.source_sha256)};
  });
  const selected=recovery?.flatMap(photo=>{
    const row=snapshots.find(snapshot=>snapshot.media_id===photo.media_id);
    if (!row || row.generation!==photo.generation) throw Error('Screen recovery generation changed');
    if (row.recordedSha===photo.sha256) return [];
    if (!row.needsScreen || row.recordedSha!==null) throw Error('Screen recovery state changed');
    return [{...row,expectedSha:photo.sha256}];
  })??snapshots;
  return screening.run({admin,postId:job.post_id,jobId:job.id,snapshots:selected,loaded:new Map(),attempted:new Set()},run);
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
  const sha=photoInputDigest(new Uint8Array(await blob.arrayBuffer()));
  if (scope.snapshots.some(row=>row.path===path && row.expectedSha && row.expectedSha!==sha)) {
    throw Error('Screen recovery R2 bytes differ from the approved certificate');
  }
  scope.loaded.set(path,sha);
}

export async function recordScreenedPhotoInputs(inputDigests: readonly string[], verdict: unknown): Promise<void> {
  const scope=screening.getStore();
  if (!scope || !inputDigests.length) return;
  const inputs=new Set(inputDigests);
  const expected=scope.snapshots.flatMap(row=>{
    const sha256=scope.loaded.get(row.path);
    return sha256 && inputs.has(sha256) ? [{media_id:row.media_id,generation:row.generation,sha256}] : [];
  });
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
