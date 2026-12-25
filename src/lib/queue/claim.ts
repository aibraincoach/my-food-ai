import { ioError, isRetriable } from "@/lib/worker/errors";
import type { SupabaseClient } from "@supabase/supabase-js";

export interface JobRow {
  id: string;
  post_id: string | null;
  kind: string;
  priority: number;
  payload: Record<string, unknown>;
  run_after: string;
  status: string;
  attempts: number;
  created_at: string;
  started_at: string | null;
  finished_at: string | null;
  error: string | null;
}

// Lowest priority number first, then oldest — FOR UPDATE SKIP LOCKED inside
// the claim_job() function. Stamps started_at and increments attempts.
export async function claimJob(admin: SupabaseClient): Promise<JobRow | null> {
  const { data, error, status } = await admin.rpc("claim_owned_job", { p_reader_format: 4 });
  if (error) throw ioError(`claim_job failed: ${error.message}`, error, status);
  // A SQL composite NULL can arrive through PostgREST as an object whose
  // fields are all null. It is not a claimed job: treating it as truthy
  // makes the drain spin through fail_job(null) until its time budget ends.
  if (!data || typeof data !== "object" || !data.id) return null;
  return data as JobRow;
}

const FINISH_RETRY_MS = 1_000;
/** Ends this attempt of the job. False means a newer run has the job by now, so its result is not ours to write.
 * The work is already saved, so a failed write is tried again instead of failing the meal. */
export async function finishJob(admin: SupabaseClient, job: Pick<JobRow, "id" | "attempts">, superseded = false, note: string | null = null): Promise<boolean> {
  for (let attempt = 1; ; attempt++) {
    const { data, error, status } = await admin.rpc("finish_job", { p_job_id: job.id, p_attempt: job.attempts, p_superseded: superseded, p_note: note });
    if (!error) return data === true;
    const failure = ioError(`finish_job failed: ${error.message}`, error, status);
    if (attempt === 3 || !isRetriable(failure)) throw failure;
    await new Promise((resolve) => setTimeout(resolve, FINISH_RETRY_MS));
  }
}
