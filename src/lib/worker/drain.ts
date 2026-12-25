import {MetaApiError, storedModelFailure} from "@/lib/meta/client";
import { FdcRateLimited, FdcUnavailable } from "@/lib/fdc/client";
import { noteFdcOutageStart } from "@/lib/fdc/outage";
import { traceContext } from "@/lib/trace/context";
import { ioError } from "@/lib/worker/errors";
import type { SupabaseClient } from "@supabase/supabase-js";
import { claimJob, finishJob } from "@/lib/queue/claim";
import { LEASE_HEARTBEAT_MS, LEASE_TTL_SECONDS, releaseLease, renewLease, tryAcquireLease } from "@/lib/queue/lease";
import { jobHandlers, runJob, type JobHandlers } from "@/lib/worker/handlers";
import { isRetriable, isSupersededJobError } from "@/lib/worker/errors";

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

// One job through the handler, with finish/retry/failed semantics. Every ending names the attempt it
// belongs to; a run that lost its job to a newer one writes nothing.
export async function drainOnce(admin: SupabaseClient, handlers: JobHandlers = jobHandlers): Promise<DrainStats> {
  const job = await claimJob(admin);
  if (!job) return { processed: 0, failed: false };
  const failJob = async (message: string, retriable: boolean): Promise<DrainStats> => {
    const { data, error, status } = await admin.rpc("fail_job", { p_job_id: job.id, p_attempt: job.attempts, p_message: message, p_retriable: retriable });
    if (error) throw ioError(`fail_job failed: ${error.message}`, error, status);
    return { processed: 1, failed: data === true };
  };
  try {
    await traceContext.run({ ...traceContext.getStore(), postId: job.post_id }, () => runJob(admin, job, handlers));
  } catch (e) {
    if (isSupersededJobError(e)) {
      await finishJob(admin, job, true);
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
        // requeue_rate_limited_job adds these to the payload as it stands (a handler may have written its own
        // fields mid-run) and sets the post's fail_reason, which PostCard shows as the retrying line.
        const counters = outage
          // An outage keeps its own counter and resets the 429 counter, so a 429
          // once USDA is back gets the full rate-limit cap.
          ? { fdc_requeues: 0, fdc_outage_requeues: outageRequeues + 1, fdc_first_at: new Date(firstAt).toISOString() }
          : { fdc_requeues: requeues + 1 };
        // A rate limit never retries before Retry-After or the schedule slot; an
        // outage follows its growing schedule and never waits past the 7 days.
        const delayMs = outage
          ? Math.min(fdcOutageDelayMin(outageRequeues) * 60_000, Math.max(1_000, remainingMs))
          : FDC_REQUEUE_DELAYS_MIN[requeues] * 60_000;
        const retryAt = Math.max(e instanceof FdcRateLimited ? e.retryAt : 0, now + delayMs);
        const { data, error, status } = await admin.rpc("requeue_rate_limited_job", {
          p_job_id: job.id, p_attempt: job.attempts, p_retry_at: new Date(retryAt).toISOString(), p_message: e.message, p_counters: counters,
        });
        if (error) throw ioError("Rate-limited job could not be rescheduled.", error, status);
        if (outage && data === true) await noteFdcOutageStart(admin);
        return { processed: 1, failed: false };
      }
      // Cap reached: the outage waits end in a distinct unavailable reason; a 429 keeps the busy copy.
      return failJob(outage ? "fdc: unavailable" : e.message, false);
    }
    // attempts was incremented by the claim; the third retriable error is final.
    return failJob(e instanceof MetaApiError ? storedModelFailure(e) : e instanceof Error ? e.message : "worker error.", isRetriable(e));
  }
  // Outside the try: the meal is saved, so trouble writing "finished" must never mark it failed.
  await finishJob(admin, job, false, job.error);
  return { processed: 1, failed: false };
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
  // Two runs may work side by side (worker_lease has two slots); each takes one job at a time.
  const drain = () => traceContext.run({ postId: null, deadlineAt: startedAt + WORKER_PROCESSING_MS }, async () => {
    while (Date.now() - startedAt <= WORK_MS) {
      const { processed } = await drainOnce(admin);
      if (processed === 0) break;
      processedJobs += processed;
      await renewLease(admin, holder, LEASE_TTL_SECONDS);
    }
  });
  const nextWake = async () => {
    const { data, error, status } = await admin.rpc("next_worker_wake");
    if (error) throw ioError(`worker remaining jobs: ${error.message}`, error, status);
    return data as string | null;
  };
  let next: string | null = null;
  try {
    await drain();
    await releaseLease(admin, holder);
    next = await nextWake();
    // A tick that found every slot taken just before the release leaves its meal to this run. Look once more,
    // and only once, so work nobody can claim yet waits for the minute cron instead of spinning.
    if (processedJobs === 0 && next && new Date(next).getTime() <= Date.now() && await tryAcquireLease(admin, holder, LEASE_TTL_SECONDS)) {
      await drain();
      await releaseLease(admin, holder);
      next = await nextWake();
    }
  } finally {
    clearInterval(heartbeat);
    await releaseLease(admin, holder).catch(() => {});
  }
  // An empty round leaves delayed/blocked work to the next minute cron wake.
  if (processedJobs === 0) return;
  if (next && tickSelf) {
    // after() awaits this timer and the self-request. Delay rather than spin
    // through new serverless invocations while the backoff is still pending.
    const delay = workerHandoffDelay(new Date(next).getTime(), startedAt);
    if (delay === null) return;
    await new Promise((resolve) => setTimeout(resolve, delay));
    if (Date.now() + HANDOFF_REQUEST_MS > startedAt + WORKER_PROCESSING_MS) return;
    await tickSelf();
  }
}
