import { ioError } from "@/lib/worker/errors";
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
  const { data, error, status } = await admin.rpc("claim_owned_job", { p_reader_format: 2 });
  if (error) throw ioError(`claim_job failed: ${error.message}`, error, status);
  // A SQL composite NULL can arrive through PostgREST as an object whose
  // fields are all null. It is not a claimed job: treating it as truthy
  // makes the drain spin through fail_job(null) until its time budget ends.
  if (!data || typeof data !== "object" || !data.id) return null;
  return data as JobRow;
}

export async function finishJob(admin: SupabaseClient, id: string, superseded = false, traceFailure: string | null = null): Promise<void> {
  const { error, status } = await admin
    .from("jobs")
    .update({ status: "finished", finished_at: new Date().toISOString(), error: superseded ? "Superseded by newer meal work" : traceFailure })
    .eq("id", id);
  if (error) throw ioError(`finish_job failed: ${error.message}`, error, status);
}
