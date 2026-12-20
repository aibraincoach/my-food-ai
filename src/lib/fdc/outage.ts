import type { SupabaseClient } from "@supabase/supabase-js";
import { ioError } from "@/lib/worker/errors";

// #1906 reopened (Dec 20 2026): USDA outage wait window, light cron probe,
// staggered release when USDA answers, and one-time recovery of failed meals.

/** The outage began between the last USDA success (02:26Z) and the first 400 (08:26Z) on 2026-12-20. */
export const FDC_OUTAGE_SINCE = "2026-12-20T08:26:00.000Z";
export const FDC_OUTAGE_RELEASE_LIMIT = 3;
export const FDC_OUTAGE_RELEASE_STAGGER_SECONDS = 20;
export const FDC_OUTAGE_RECOVERY_DELAY_SECONDS = 120;
const FDC_SEARCH_URL = "https://api.nal.usda.gov/fdc/v1/foods/search";
const PROBE_TIMEOUT_MS = 8_000;

export type OutageMark = "start" | "end";

// Outage start and end are recorded once per transition in fdc_outage_state
// (outage_started_at / outage_ended_at) and logged as one fixed, private-free
// console line where the transition happens. No new service or environment;
// team paging stays with the existing host alarm.
export function logOutageMark(kind: OutageMark): void {
  console.info(`fdc outage ${kind} recorded`);
}

/** One light USDA request: 'up' only for a normal 200 search answer, 'down' for anything else. */
export async function probeFdcAvailability(fetchImpl?: typeof fetch): Promise<"up" | "down"> {
  const key = process.env.FDC_API_KEY;
  if (!key) return "down";
  const params = new URLSearchParams({ api_key: key, query: "apple", pageSize: "1" });
  try {
    const request = fetchImpl ?? fetch;
    const response = await request(`${FDC_SEARCH_URL}?${params.toString()}`, {
      method: "GET",
      headers: { accept: "application/json" },
      cache: "no-store",
      signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
    });
    if (response.status !== 200) {
      await response.body?.cancel().catch(() => {});
      return "down";
    }
    const payload = await response.json() as { foods?: unknown };
    return Array.isArray(payload?.foods) ? "up" : "down";
  } catch {
    return "down";
  }
}

/** First FdcUnavailable requeue records the outage start once. Never throws. */
export async function noteFdcOutageStart(
  admin: SupabaseClient,
  announce: (kind: OutageMark) => void = logOutageMark,
): Promise<boolean> {
  try {
    const { data, error } = await admin.rpc("note_fdc_outage_start");
    if (error || data !== true) return false;
    announce("start");
    return true;
  } catch {
    return false;
  }
}

export interface OutageMaintenance {
  recovered: number;
  probed: boolean;
  released: number;
  marks: OutageMark[];
}

/**
 * Cron-tick maintenance, called from GET /api/jobs/tick:
 * 1. once after this ships, recover meals that failed in this outage;
 * 2. while outage jobs wait, claim at most one probe every five minutes;
 * 3. when the probe answers normally, record the end once and release a few
 *    waiting meals at a time, staggered.
 */
export async function maintainFdcOutage(admin: SupabaseClient, options: {
  probe?: () => Promise<"up" | "down">;
  announce?: (kind: OutageMark) => void;
} = {}): Promise<OutageMaintenance> {
  const probe = options.probe ?? (() => probeFdcAvailability());
  const announce = options.announce ?? logOutageMark;
  const marks: OutageMark[] = [];
  let recovered = 0, probed = false, released = 0;

  const state = await admin.from("fdc_outage_state").select("recovered_at").eq("id", true).maybeSingle();
  if (state.error) throw ioError(`fdc outage state could not be read: ${state.error.message}`, state.error, state.status);
  const alreadyRecovered = Boolean((state.data as { recovered_at?: unknown } | null)?.recovered_at);
  if (!alreadyRecovered) {
    const recovery = await admin.rpc("recover_fdc_outage_failed_meals", {
      p_since: FDC_OUTAGE_SINCE, p_requeue_seconds: FDC_OUTAGE_RECOVERY_DELAY_SECONDS,
    });
    if (recovery.error) throw ioError(`fdc outage recovery failed: ${recovery.error.message}`, recovery.error, recovery.status);
    recovered = typeof recovery.data === "number" ? recovery.data : 0;
    const stamp = new Date().toISOString();
    const mark = await admin.from("fdc_outage_state").update({ recovered_at: stamp, updated_at: stamp }).eq("id", true).is("recovered_at", null);
    if (mark.error) throw ioError(`fdc outage recovery marker could not be saved: ${mark.error.message}`, mark.error, mark.status);
    if (recovered > 0) {
      const started = await admin.rpc("note_fdc_outage_start");
      if (!started.error && started.data === true) { announce("start"); marks.push("start"); }
    }
  }

  const waiting = await admin.from("jobs").select("id", { count: "exact", head: true }).eq("status", "queued").eq("error", "fdc: unavailable");
  if (waiting.error) throw ioError(`fdc outage waiting jobs could not be counted: ${waiting.error.message}`, waiting.error, waiting.status);
  if ((waiting.count ?? 0) > 0) {
    const claimed = await admin.rpc("claim_fdc_outage_probe");
    if (claimed.error) throw ioError(`fdc outage probe could not be claimed: ${claimed.error.message}`, claimed.error, claimed.status);
    if (claimed.data === true) {
      probed = true;
      if (await probe() === "up") {
        const ended = await admin.rpc("note_fdc_outage_end");
        if (!ended.error && ended.data === true) { announce("end"); marks.push("end"); }
        const result = await admin.rpc("release_fdc_outage_jobs", {
          p_limit: FDC_OUTAGE_RELEASE_LIMIT, p_stagger_seconds: FDC_OUTAGE_RELEASE_STAGGER_SECONDS,
        });
        if (result.error) throw ioError(`fdc outage jobs could not be released: ${result.error.message}`, result.error, result.status);
        released = typeof result.data === "number" ? result.data : 0;
      }
    }
  }
  return { recovered, probed, released, marks };
}
