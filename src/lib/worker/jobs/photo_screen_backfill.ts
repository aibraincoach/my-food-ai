import type {JobHandler} from '@/lib/worker/handlers';
import {ioError} from '@/lib/worker/errors';
import {traceContext} from '@/lib/trace/context';
import {withJobTraces} from '@/lib/trace/batch';
import {withJobPhotos} from '@/lib/pipeline/photo-loader';
import {withBackfillScreening} from '@/lib/moderation/photo-screen-context';
import {screenRemainingPhotos} from '@/lib/moderation/remaining-photos';
import {BACKFILL_CHUNK,BACKFILL_PACE_SECONDS,foldBackfillChunk,groupBackfillRows,readBackfillProgress,type BackfillRow,type MealOutcome} from '@/lib/moderation/photo-screen-backfill';

// Leave room for a meal's screening call and the continuation write.
const MEAL_RESERVE_MS = 90_000;

/** One chunk: admit up to ten unscreened photos, screen each meal's chosen
 * photos in one call, record counts, then queue the single successor. */
const backfill: JobHandler = async (admin, job) => {
  if (job.post_id) throw Error('Photo screening backfill has no meal.');
  const before=readBackfillProgress(job.payload);
  const {data,error,status}=await admin.rpc('admit_photo_screen_backfill',{p_job:job.id,p_limit:BACKFILL_CHUNK,p_skip:before.skip});
  if (error) throw ioError('Backfill photos could not be chosen.',error,status);
  const rows=(data??[]) as BackfillRow[];
  const outcomes: MealOutcome[]=[];
  for (const meal of groupBackfillRows(rows)) {
    const deadlineAt=traceContext.getStore()?.deadlineAt;
    if (deadlineAt!==undefined && deadlineAt-Date.now()<MEAL_RESERVE_MS) break; // Left pending for the successor.
    const ids=meal.rows.map(row=>row.media_id);
    try {
      await withJobPhotos(()=>withJobTraces(admin,{id:job.id,post_id:meal.postId,error:null},()=>
        withBackfillScreening(admin,job.id,meal.postId,meal.rows.map(row=>({media_id:row.media_id,generation:row.generation,path:row.storage_path})),
          ()=>screenRemainingPhotos(admin))));
    } catch (cause) {
      console.error('Backfill screening failed for a meal:',cause instanceof Error?cause.message:'unknown error');
      outcomes.push({ok:false,mediaIds:ids});
      if (foldBackfillChunk(before,outcomes,rows.length).stopped) break;
      continue;
    }
    const read=await admin.from('post_photo_screens').select('media_id,verdict').in('media_id',ids);
    if (read.error) throw ioError('Backfill verdicts could not be read.',read.error,read.status);
    const verdicts=(read.data??[]).map(row=>String(row.verdict));
    // A call that left a chosen photo unscreened is a failure, never a retry
    // loop: the photo is skipped for the rest of this run and counted.
    if (verdicts.length<ids.length||verdicts.includes('pending')) outcomes.push({ok:false,mediaIds:(read.data??[]).filter(row=>row.verdict==='pending').map(row=>String(row.media_id)).concat(ids.filter(id=>!(read.data??[]).some(row=>row.media_id===id)))});
    else outcomes.push({ok:true,verdicts});
    if (foldBackfillChunk(before,outcomes,rows.length).stopped) break;
  }
  const after=foldBackfillChunk(before,outcomes,rows.length);
  const next=await admin.rpc('enqueue_photo_screen_backfill',{p_after:job.id,p_payload:after,
    p_continue:!after.stopped&&!after.finished,p_delay_seconds:BACKFILL_PACE_SECONDS});
  if (next.error) throw ioError('Backfill continuation could not be saved.',next.error,next.status);
};
export default backfill;
