import {PHOTO_SAFETY_VALUES,type PhotoSafety} from './photo-safety';

// #1689: photos that were current before screening existed are screened in
// chunks of ten, one job at a time, through the same call as new uploads.
export const BACKFILL_CHUNK = 10;
export const BACKFILL_STOP_AFTER_FAILURES = 3;
export const BACKFILL_PACE_SECONDS = 60;
const MAX_SKIPPED = 200;

export type BackfillTotals = {screened: number; failed: number} & Record<PhotoSafety, number>;
// A malformed id would break the uuid[] cast on every retry of the chunk.
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export type BackfillProgress = {totals: BackfillTotals; consecutive_failures: number; skip: string[]; stopped?: string; finished?: boolean};
export type BackfillRow = {media_id: string; post_id: string; generation: string; storage_path: string};

const count = (value: unknown) => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : 0;

export function emptyBackfillProgress(): BackfillProgress {
  return {totals:{screened:0,failed:0,...Object.fromEntries(PHOTO_SAFETY_VALUES.map(v=>[v,0]))} as BackfillTotals,consecutive_failures:0,skip:[]};
}

/** A job payload carries its run's progress; anything malformed starts at zero. */
export function readBackfillProgress(payload: unknown): BackfillProgress {
  const progress=(payload as {progress?: Partial<BackfillProgress>}|null)?.progress;
  const empty=emptyBackfillProgress();
  if (!progress || typeof progress !== 'object') return empty;
  const totals=progress.totals as Partial<BackfillTotals>|undefined;
  for (const key of Object.keys(empty.totals) as (keyof BackfillTotals)[]) empty.totals[key]=count(totals?.[key]);
  empty.consecutive_failures=count(progress.consecutive_failures);
  empty.skip=Array.isArray(progress.skip)?progress.skip.filter((id): id is string=>typeof id==='string'&&UUID.test(id)).slice(-MAX_SKIPPED):[];
  return empty;
}

/** Keep the chunk's order and meet each meal once: its photos share one call. */
export function groupBackfillRows(rows: readonly BackfillRow[]): {postId: string; rows: BackfillRow[]}[] {
  const groups=new Map<string,BackfillRow[]>();
  for (const row of rows) groups.set(row.post_id,[...(groups.get(row.post_id)??[]),row]);
  return [...groups].map(([postId,group])=>({postId,rows:group}));
}

// One screening call for one meal's photos. `threw`: the call failed and
// none of `ids` was decided. `failed`: photos still undecided after the call.
// `unreadable`: the model's answer was coerced to 'unknown'.
export type MealOutcome = {ids: string[]; threw: boolean; verdicts: string[]; failed: string[]; unreadable: boolean};
// Planner, 21:50Z: more than this many held-'unknown' photos in one chunk, or
// any unreadable answer, signals a model or parser fault: stop and report.
export const BACKFILL_MAX_UNKNOWN_PER_CHUNK = 2;

/** Fold one chunk into the run. Failed photos are skipped for the rest of this
 * run and counted; three failed calls in a row stop it, as do the breaker and
 * more failed photos than the skip list holds. */
export function foldBackfillChunk(before: BackfillProgress, outcomes: readonly MealOutcome[], chosen: number): BackfillProgress {
  const next: BackfillProgress = {totals:{...before.totals},consecutive_failures:before.consecutive_failures,skip:[...before.skip]};
  let unknown=0,unreadable=false;
  for (const outcome of outcomes) {
    const failed=outcome.threw?outcome.ids:outcome.failed;
    if (failed.length) {
      next.totals.failed+=failed.length;
      next.skip=[...next.skip,...failed];
      next.consecutive_failures+=1;
    } else next.consecutive_failures=0;
    if (!outcome.threw) for (const verdict of outcome.verdicts) {
      next.totals.screened+=1;
      const key=(PHOTO_SAFETY_VALUES as readonly string[]).includes(verdict)?verdict as PhotoSafety:'unknown';
      next.totals[key]+=1;
      if (key==='unknown') unknown+=1;
    }
    unreadable ||= outcome.unreadable;
    if (next.consecutive_failures>=BACKFILL_STOP_AFTER_FAILURES) {next.stopped='consecutive_model_failures';return next;}
    // Failures that alternate with successes never trip the three-in-a-row
    // stop, so the run stops when the skip list is full: dropping an id would
    // let that photo be chosen again in the same run. The stored list keeps
    // the newest ids; the run ends here, so none is chosen again.
    if (next.skip.length>MAX_SKIPPED) {next.skip=next.skip.slice(-MAX_SKIPPED);next.stopped='too_many_failed_photos';return next;}
  }
  if (unreadable) next.stopped='unreadable_model_answer';
  else if (unknown>BACKFILL_MAX_UNKNOWN_PER_CHUNK) next.stopped='unknown_circuit_breaker';
  else if (chosen===0) next.finished=true;
  return next;
}
