import {MetaApiError, storedModelFailure} from "@/lib/meta/client";
import { FdcRateLimited, FdcUnavailable } from "@/lib/fdc/client";
import { noteFdcOutageStart } from "@/lib/fdc/outage";
import { traceContext } from "@/lib/trace/context";
import { ioError } from "@/lib/worker/errors";
import type { SupabaseClient } from "@supabase/supabase-js";
import { claimJob, finishJob } from "@/lib/queue/claim";
import { LEASE_HEARTBEAT_MS, LEASE_TTL_SECONDS, releaseLease, renewLease } from "@/lib/queue/lease";
import { jobHandlers, runJob, type JobHandlers } from "@/lib/worker/handlers";
import { isRetriable, isSupersededJobError } from "@/lib/worker/errors";
import { workerConcurrency } from "@/lib/worker/concurrency";

import { WORKER_PROCESSING_MS, HANDOFF_REQUEST_MS, workerHandoffDelay } from "./budget";

const WORK_MS = 60_000;
// Real 429 rate limits: bounded requeue 2, 5, 15, 30, 60, then 60 minutes, capped at 6.
export const FDC_REQUEUE_DELAYS_MIN = [2, 5, 15, 30, 60, 60] as const;
// USDA outage: waits grow to at most 60 minutes and keep going for up to 7 days
// from the first failure (payload fdc_first_at), then fail with 'fdc: unavailable'.
// PM14 15:47Z: 7 days (not 24 hours) so a weekend or holiday outage does not end
// waiting meals before USDA staff are back. This constant is the one source.
export const FDC_OUTAGE_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
export function fdcOutageDelayMin(requeues: number): number {
  return requeues < 4 ? FDC_REQUEUE_DELAYS_MIN[requeues] : 60;
}
function fdcRequeueCount(payload: unknown): number {
  const value = Number((payload as { fdc_requeues?: unknown } | null)?.fdc_requeues);
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
}
// Outage retries use their own counter so a real 429 after an outage still gets
// the full 6-requeue cap. Jobs queued before the split carry fdc_requeues only.
function fdcOutageRequeueCount(payload: unknown): number {
  const record = payload as { fdc_outage_requeues?: unknown; fdc_requeues?: unknown } | null;
  const value = Number(record?.fdc_outage_requeues ?? record?.fdc_requeues);
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
}
function fdcFirstFailureAt(payload: unknown, now: number): number {
  const value = (payload as { fdc_first_at?: unknown } | null)?.fdc_first_at;
  const parsed = typeof value === "string" ? Date.parse(value) : NaN;
  return Number.isFinite(parsed) ? parsed : now;
}

export interface DrainStats {
  processed: number;
  failed: boolean;
}

// One job through the handler, with finish/retry/failed semantics.
export async function drainOnce(admin: SupabaseClient, handlers: JobHandlers = jobHandlers): Promise<DrainStats> {
  const job = await claimJob(admin);
  if (!job) return { processed: 0, failed: false };
  try {
    await traceContext.run({ ...traceContext.getStore(), postId: job.post_id }, () => runJob(admin, job, handlers));
    await finishJob(admin, job.id, false, job.error);
    return { processed: 1, failed: false };
  } catch (e) {
    if (isSupersededJobError(e)) {
      await finishJob(admin, job.id, true);
      return { processed: 1, failed: false };
    }
    if (e instanceof FdcRateLimited || e instanceof FdcUnavailable) {
      const outage = e instanceof FdcUnavailable;
      const requeues = fdcRequeueCount(job.payload);
      const outageRequeues = fdcOutageRequeueCount(job.payload);
      const now = Date.now();
      const firstAt = outage ? fdcFirstFailureAt(job.payload, now) : now;
      // A 429 stops at the 6-requeue cap; an outage waits up to 7 days from its first failure.
      const remainingMs = outage ? firstAt + FDC_OUTAGE_WINDOW_MS - now : 0;
      const capped = outage ? remainingMs <= 0 : requeues >= FDC_REQUEUE_DELAYS_MIN.length;
      if (!capped) {
        // Merge the counter into the latest running payload (a handler may have
        // written its own fields mid-run). requeue_rate_limited_job sets the post's
        // fail_reason to 'fdc: rate limited', which PostCard shows as the retrying line.
        const current = await admin.from("jobs").select("payload").eq("id", job.id).eq("status", "running").maybeSingle();
        if (current.error) throw ioError(`fdc requeue payload could not be read: ${current.error.message}`, current.error, current.status);
        if (!current.data) return { processed: 1, failed: false }; // no longer our running job: leave it to its new owner
        const patch: Record<string, unknown> = outage
          // An outage keeps its own counter and resets the 429 counter, so a 429
          // once USDA is back gets the full rate-limit cap.
          ? { ...((current.data as { payload?: Record<string, unknown> }).payload ?? {}), fdc_requeues: 0, fdc_outage_requeues: outageRequeues + 1, fdc_first_at: new Date(firstAt).toISOString() }
          : { ...((current.data as { payload?: Record<string, unknown> }).payload ?? {}), fdc_requeues: requeues + 1 };
        const saved = await admin.from("jobs").update({ payload: patch }).eq("id", job.id).eq("status", "running").select("id").maybeSingle();
        if (saved.error) throw ioError(`fdc requeue count could not be saved: ${saved.error.message}`, saved.error, saved.status);
        if (!saved.data) return { processed: 1, failed: false }; // no longer our running job: leave it to its new owner
        // A rate limit never retries before Retry-After or the schedule slot; an
        // outage follows its growing schedule and never waits past the 7 days.
        const delayMs = outage
          ? Math.min(fdcOutageDelayMin(outageRequeues) * 60_000, Math.max(1_000, remainingMs))
          : FDC_REQUEUE_DELAYS_MIN[requeues] * 60_000;
        const retryAt = Math.max(e instanceof FdcRateLimited ? e.retryAt : 0, now + delayMs);
        const { error, status } = await admin.rpc("requeue_rate_limited_job", {
          p_job_id: job.id, p_retry_at: new Date(retryAt).toISOString(), p_message: e.message,
        });
        if (error) throw ioError("Rate-limited job could not be rescheduled.", error, status);
        if (outage) await noteFdcOutageStart(admin);
        return { processed: 1, failed: false };
      }
      // Cap reached: the outage waits end in a distinct unavailable reason; a 429 keeps the busy copy.
      const { error, status } = await admin.rpc("fail_job", {
        p_job_id: job.id, p_message: outage ? "fdc: unavailable" : e.message, p_retriable: false,
      });
      if (error) throw ioError(`fail_job failed: ${error.message}`, error, status);
      return { processed: 1, failed: true };
    }
    // The database locks the running job and commits job/post failure together.
    // attempts was incremented by claim_job; the third retriable error is final.
    const { error, status } = await admin.rpc("fail_job", {
      p_job_id: job.id,
      p_message: e instanceof MetaApiError ? storedModelFailure(e) : e instanceof Error ? e.message : "worker error.",
      p_retriable: isRetriable(e),
    });
    if (error) throw ioError(`fail_job failed: ${error.message}`, error, status);
    return { processed: 1, failed: true };
  }
}

// Started in the background with after() by whichever request ticked the
// queue. Stops when the queue is empty or after 60 s of work, releases the
// lease, and re-ticks once if work remains so nothing stalls.
export async function runWorker(
  admin: SupabaseClient,
  holder: string,
  tickSelf?: () => Promise<void>
): Promise<void> {
  const startedAt = Date.now();
  let processedJobs = 0;
  const heartbeat = setInterval(() => { void renewLease(admin, holder, LEASE_TTL_SECONDS).catch(() => {}); }, LEASE_HEARTBEAT_MS);
  try {
    const concurrency = workerConcurrency(process.env.WORKER_CONCURRENCY);
    // Each lane claims through the same SKIP LOCKED RPC. Await every lane
    // before releasing the shared lease, including when another lane fails.
    const lanes = await traceContext.run({ postId: null, deadlineAt: startedAt + WORKER_PROCESSING_MS }, () => Promise.allSettled(Array.from({ length: concurrency }, async () => {
      for (;;) {
        if (Date.now() - startedAt > WORK_MS) break;
        const { processed } = await drainOnce(admin);
        if (processed === 0) break;
        processedJobs += processed;
        await renewLease(admin, holder, LEASE_TTL_SECONDS);
      }
    })));
    const failed = lanes.find((lane) => lane.status === "rejected");
    if (failed?.status === "rejected") throw failed.reason;
  } finally {
    clearInterval(heartbeat);
    await releaseLease(admin, holder).catch(() => {});
  }
  // An empty round leaves delayed/blocked work to the next minute cron wake.
  if (processedJobs === 0) return;
  const { data: next, error, status } = await admin.rpc("next_worker_wake");
  if (error) throw ioError(`worker remaining jobs: ${error.message}`, error, status);
  if (next && tickSelf) {
    // after() awaits this timer and the self-request. Delay rather than spin
    // through new serverless invocations while the backoff is still pending.
    const delay = workerHandoffDelay(new Date(next as string).getTime(), startedAt);
    if (delay === null) return;
    await new Promise((resolve) => setTimeout(resolve, delay));
    if (Date.now() + HANDOFF_REQUEST_MS > startedAt + WORKER_PROCESSING_MS) return;
    await tickSelf();
  }
}
