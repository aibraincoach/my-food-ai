import type {JobHandler} from '@/lib/worker/handlers';
import type {SupabaseClient} from '@supabase/supabase-js';
import {ioError} from '@/lib/worker/errors';
import {traceContext} from '@/lib/trace/context';
import {withJobTraces} from '@/lib/trace/batch';
import {withJobPhotos} from '@/lib/pipeline/photo-loader';
import {readPhotoSafety} from '@/lib/moderation/photo-safety';
import {withBackfillScreening} from '@/lib/moderation/photo-screen-context';
import {screenRemainingPhotos} from '@/lib/moderation/remaining-photos';
import {BACKFILL_CHUNK,BACKFILL_PACE_SECONDS,foldBackfillChunk,groupBackfillRows,readBackfillProgress,type BackfillRow,type MealOutcome} from '@/lib/moderation/photo-screen-backfill';

// Leave room for a meal's screening call and the continuation write.
const MEAL_RESERVE_MS = 90_000;
const timeLeft=()=>{const deadlineAt=traceContext.getStore()?.deadlineAt;return deadlineAt===undefined||deadlineAt-Date.now()>=MEAL_RESERVE_MS;};

/** Screen one meal's chosen photos in one call, then read where each landed. */
async function screenMeal(admin: SupabaseClient, jobId: string, postId: string, rows: readonly BackfillRow[]): Promise<{outcome: MealOutcome; retry: BackfillRow[]}> {
  const ids=rows.map(row=>row.media_id);
  let answers: unknown[];
  try {
    ({answers}=await withJobPhotos(()=>withJobTraces(admin,{id:jobId,post_id:postId,error:null},()=>
      withBackfillScreening(admin,jobId,postId,rows.map(row=>({media_id:row.media_id,generation:row.generation,path:row.storage_path})),
        ()=>screenRemainingPhotos(admin)))));
  } catch (cause) {
    console.error('Backfill screening failed for a meal:',cause instanceof Error?cause.message:'unknown error');
    return {outcome:{ids,threw:true,verdicts:[],failed:[],unreadable:false},retry:[]};
  }
  const read=await admin.from('post_photo_screens').select('media_id,verdict,backfill_unknowns').in('media_id',ids);
  // A failed readback is this meal's failure, not the run's end: its photos are
  // skipped and counted, and repeated failures trip the three-in-a-row stop.
  if (read.error) {
    console.error('Backfill verdicts could not be read for a meal.');
    return {outcome:{ids,threw:true,verdicts:[],failed:[],unreadable:false},retry:[]};
  }
  const found=new Map((read.data??[]).map(row=>[String(row.media_id),row]));
  const verdicts: string[]=[],failed: string[]=[],retry: BackfillRow[]=[];
  for (const row of rows) {
    const screen=found.get(row.media_id);
    if (!screen) failed.push(row.media_id);
    // A first 'unknown' leaves the photo pending for one retry (0143).
    else if (screen.verdict==='pending' && screen.backfill_unknowns===1) retry.push(row);
    // Never a retry loop: a photo the call left undecided is a failure.
    else if (screen.verdict==='pending') failed.push(row.media_id);
    else verdicts.push(String(screen.verdict));
  }
  const unreadable=answers.some(answer=>answer!=='unknown'&&readPhotoSafety(answer)==='unknown');
  return {outcome:{ids,threw:false,verdicts,failed,unreadable},retry};
}

/** One chunk: admit up to ten unscreened photos, screen each meal's photos in
 * one call, retry first 'unknown' answers once, record counts and queue the
 * single successor unless the run is finished, failing or tripped. */
const backfill: JobHandler = async (admin, job) => {
  if (job.post_id) throw Error('Photo screening backfill has no meal.');
  const before=readBackfillProgress(job.payload);
  const {data,error,status}=await admin.rpc('admit_photo_screen_backfill',{p_job:job.id,p_limit:BACKFILL_CHUNK,p_skip:before.skip});
  if (error) throw ioError('Backfill photos could not be chosen.',error,status);
  const rows=(data??[]) as BackfillRow[];
  const outcomes: MealOutcome[]=[],retries: {postId: string; rows: BackfillRow[]}[]=[];
  const stopped=()=>Boolean(foldBackfillChunk(before,outcomes,rows.length).stopped);
  for (const meal of groupBackfillRows(rows)) {
    if (!timeLeft()) break; // Left pending for the successor.
    const {outcome,retry}=await screenMeal(admin,job.id,meal.postId,meal.rows);
    outcomes.push(outcome);
    if (retry.length) retries.push({postId:meal.postId,rows:retry});
    if (stopped()) break;
  }
  for (const meal of stopped()?[]:retries) {
    if (!timeLeft()) break; // Still pending with one 'unknown': the successor retries.
    const {outcome,retry}=await screenMeal(admin,job.id,meal.postId,meal.rows);
    // A retry can't be pending-with-one-unknown again: a second 'unknown' holds.
    outcomes.push({...outcome,failed:[...outcome.failed,...retry.map(row=>row.media_id)]});
    if (stopped()) break;
  }
  const after=foldBackfillChunk(before,outcomes,rows.length);
  const next=await admin.rpc('enqueue_photo_screen_backfill',{p_after:job.id,p_payload:after,
    p_continue:!after.stopped&&!after.finished,p_delay_seconds:BACKFILL_PACE_SECONDS});
  if (next.error) throw ioError('Backfill continuation could not be saved.',next.error,next.status);
};
export default backfill;
