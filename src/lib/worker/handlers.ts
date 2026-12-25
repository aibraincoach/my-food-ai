import {withModelBudget} from '@/lib/limits/model-budget';
import {mediaDualWriteEnabled} from '@/lib/media/store/write-server';
import {ensureMirroredPostPhotos} from '@/lib/pipeline/photo-mirror';
import { withJobTraces } from "@/lib/trace/batch";
import { withJobPhotos } from "@/lib/pipeline/photo-loader";
import {withPhotoScreening} from '@/lib/moderation/photo-screen-context';
import {screenRemainingPhotos} from '@/lib/moderation/remaining-photos';
import type { SupabaseClient } from "@supabase/supabase-js";
import type { JobRow } from "@/lib/queue/claim";
export type JobHandler = (admin: SupabaseClient, job: JobRow) => Promise<void>;
export type JobHandlers = Readonly<Record<string, JobHandler>>;

// Fixed module paths keep dispatch explicit while tick can boot without loading
// food analysis, image parsing or push dependencies until a job actually runs.
const lazy = (load: () => Promise<{ default: JobHandler }>): JobHandler =>
  async (admin, job) => (await load()).default(admin, job);

export const jobHandlers: JobHandlers = Object.freeze({
  report_mail: lazy(() => import("@/lib/worker/jobs/report_mail")),
  analyze: lazy(() => import("@/lib/worker/jobs/analyze")),
  correct: lazy(() => import("@/lib/worker/jobs/correct")),
  recompute: lazy(() => import("@/lib/worker/jobs/recompute")),
  remainder: lazy(() => import("@/lib/worker/jobs/remainder")),
  card_backfill: lazy(() => import("@/lib/worker/jobs/card_backfill")),
  screen_recovery: lazy(() => import("@/lib/worker/jobs/screen_recovery")),
  media_cleanup: lazy(() => import("@/lib/worker/jobs/media_cleanup")),
});

// Tests pass their own table (including fixture kinds); production always uses the one above.
export async function runJob(admin: SupabaseClient, job: JobRow, handlers: JobHandlers = jobHandlers): Promise<void> {
  const run = Object.hasOwn(handlers, job.kind) ? handlers[job.kind] : undefined;
  if (!run) throw new Error("worker: unknown job kind.");
  const screen=handlers===jobHandlers && ['analyze','correct','recompute','remainder'].includes(job.kind);
  const execute = () => withJobPhotos(() => withJobTraces(admin, job, async () => {
    // The storage copies are made beside the analysis, not before it (#1903). Every save that can make
    // the meal ready waits for the same copies first, so a meal is never ready before they are all stored and checked.
    const copies=mediaDualWriteEnabled()&&job.post_id&&['analyze','correct','recompute','remainder','card_backfill'].includes(job.kind)
      ?ensureMirroredPostPhotos(admin,job.post_id):Promise.resolve();
    // A failed copy is thrown where it is awaited; until then it must not count as unhandled.
    const copiesSettled=copies.catch(()=>{});
    try{
      if(job.post_id)await withModelBudget(admin,{postId:job.post_id},async()=>{
        await run(admin,job);
        // Also for a meal that stopped at a question, which never reaches markReady.
        await copies;
        if(screen)await screenRemainingPhotos(admin);
      });
      else await run(admin,job);
    }finally{await copiesSettled;}
  }));
  if (screen) await withPhotoScreening(admin,job,execute);
  else await execute();
}
