import type { SupabaseClient } from "@supabase/supabase-js";
import { abortSignals } from "@/lib/cancellation";
import { ioError } from "@/lib/worker/errors";

// #1906 reopened (Dec 20 2026): USDA outage wait window, light cron probe
// and staggered release when USDA answers.

export const FDC_OUTAGE_RELEASE_LIMIT = 3;
export const FDC_OUTAGE_RELEASE_STAGGER_SECONDS = 20;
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
      signal: abortSignals.timeout(PROBE_TIMEOUT_MS),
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

/** Whether an outage is open now: one was recorded and USDA has not answered a probe since. */
export async function fdcOutageOpen(admin: SupabaseClient): Promise<boolean> {
  const { data, error, status } = await admin.from("fdc_outage_state").select("outage_active").eq("id", true).maybeSingle();
  if (error) throw ioError(`fdc outage state could not be read: ${error.message}`, error, status);
  return data?.outage_active === true;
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
  probed: boolean;
  released: number;
  marks: OutageMark[];
}

/**
 * Cron-tick maintenance, called from GET /api/jobs/tick:
 * 1. while outage jobs wait, claim at most one probe every five minutes;
 * 2. when the probe answers normally, record the end once and release a few
 *    waiting meals at a time, staggered.
 */
export async function maintainFdcOutage(admin: SupabaseClient, options: {
  probe?: () => Promise<"up" | "down">;
  announce?: (kind: OutageMark) => void;
} = {}): Promise<OutageMaintenance> {
  const probe = options.probe ?? (() => probeFdcAvailability());
  const announce = options.announce ?? logOutageMark;
  const marks: OutageMark[] = [];
  let probed = false, released = 0;

  const waiting = await admin.rpc("fdc_outage_waiting_jobs");
  if (waiting.error) throw ioError(`fdc outage waiting jobs could not be counted: ${waiting.error.message}`, waiting.error, waiting.status);
  if (Number(waiting.data) > 0) {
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
  return { probed, released, marks };
}
