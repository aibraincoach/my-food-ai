import {PHOTO_SAFETY_VALUES,type PhotoSafety} from './photo-safety';

// #1689: photos that were current before screening existed are screened in
// chunks of ten, one job at a time, through the same call as new uploads.
export const BACKFILL_CHUNK = 10;
export const BACKFILL_STOP_AFTER_FAILURES = 3;
export const BACKFILL_PACE_SECONDS = 60;
const MAX_SKIPPED = 200;

export type BackfillTotals = {screened: number; failed: number} & Record<PhotoSafety, number>;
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
  empty.skip=Array.isArray(progress.skip)?progress.skip.filter((id): id is string=>typeof id==='string').slice(-MAX_SKIPPED):[];
  return empty;
}

/** Keep the chunk's order and meet each meal once: its photos share one call. */
export function groupBackfillRows(rows: readonly BackfillRow[]): {postId: string; rows: BackfillRow[]}[] {
  const groups=new Map<string,BackfillRow[]>();
  for (const row of rows) groups.set(row.post_id,[...(groups.get(row.post_id)??[]),row]);
  return [...groups].map(([postId,group])=>({postId,rows:group}));
}

export type MealOutcome = {ok: true; verdicts: string[]} | {ok: false; mediaIds: string[]};

/** Fold one chunk into the run. A meal whose call failed is skipped for the
 * rest of this run and counted; three failed meals in a row stop the run. */
export function foldBackfillChunk(before: BackfillProgress, outcomes: readonly MealOutcome[], chosen: number): BackfillProgress {
  const next: BackfillProgress = {totals:{...before.totals},consecutive_failures:before.consecutive_failures,skip:[...before.skip]};
  for (const outcome of outcomes) {
    if (!outcome.ok) {
      next.totals.failed+=outcome.mediaIds.length;
      next.skip=[...next.skip,...outcome.mediaIds].slice(-MAX_SKIPPED);
      next.consecutive_failures+=1;
      if (next.consecutive_failures>=BACKFILL_STOP_AFTER_FAILURES) {next.stopped='consecutive_model_failures';return next;}
      continue;
    }
    next.consecutive_failures=0;
    for (const verdict of outcome.verdicts) {
      if (verdict==='pending') continue;
      next.totals.screened+=1;
      const key=(PHOTO_SAFETY_VALUES as readonly string[]).includes(verdict)?verdict as PhotoSafety:'unknown';
      next.totals[key]+=1;
    }
  }
  if (chosen===0) next.finished=true;
  return next;
}
