import {abortSignals} from '@/lib/cancellation';
import { createAdminClient } from "@/lib/supabase/admin";
import { traceContext } from "./context";

export type CallKind = "sam" | "spark_identify" | "spark_correct" | "spark_same_meal" | "spark_search" | "fdc" | "transcribe" | "spark_label" | "spark_remainder" | "photo_check" | "mext";
type Details = { text?: unknown; usage?: { input_tokens?: number; output_tokens?: number } | null; fdcId?: number | null; referenceRef?: `mext:${string}` };

const SENSITIVE_KEY = /image_url|audio|raster|mask|authorization|api[_-]?key|token$|secret|pass(word|wd|phrase)|pwd|cookie/i;
export const TRACE_WRITE_TIMEOUT_MS = 3000;
export const TRACE_TEXT_LIMIT = 512;

export function truncateWellFormed(text: string, limit: number): string {
  const truncated = text.slice(0, limit);
  const last = truncated.charCodeAt(truncated.length - 1);
  return (last >= 0xD800 && last <= 0xDBFF ? truncated.slice(0, -1) : truncated).toWellFormed();
}

// Credentials typed into free text (a caption, a transcript, a model reply) have no key name to filter on.
function redactCredentials(text: string): string {
  const label = "authorization|api[_-]?key|access[_-]?token|refresh[_-]?token|secret|pass(?:word|wd|phrase)|pwd";
  // No boundary before the word, so OPENAI_API_KEY and my_secret count; the rest
  // of a name may follow it, as in API_KEY_PROD. Bounded, so long text stays quick.
  const name = `(?:${label})(?:key|[_.-][\\w.-]{0,64})?`;
  return text
    .replace(/\bBearer\s+[A-Za-z0-9._~+\/=-]{6,}/gi, "Bearer [credential omitted]")
    // JSON-style pair: "password": "value" (quoted value, any characters inside).
    .replace(new RegExp(`(${name}"\\s*:\\s*)("[^"]*"|'[^']*'|[^\\s,}\\]]+)`, "gi"), '$1"[credential omitted]"')
    // Assignment: password=value, password: "two words", password=two word passphrase. A labelled credential is
    // redacted to the end of its quoted value, or conservatively to the end of the line, comma or semicolon.
    .replace(new RegExp(`(${name})(\\s*[:=]\\s*)("[^"]*"|'[^']*'|[^\\r\\n,;]+)`, "gi"), "$1$2[credential omitted]");
}

// Keep readable prompts/results, but never persist image/audio bytes, masks,
// signed media URLs, or credentials accidentally embedded in a structured call or in text.
export function traceText(value: unknown): string {
  const safe = JSON.stringify(value, function (key, entry: unknown) {
    if (SENSITIVE_KEY.test(key)) return "[omitted]";
    if (ArrayBuffer.isView(entry) || entry instanceof ArrayBuffer) return "[binary omitted]";
    if (typeof entry === "string") {
      // JSON text (a model reply, a serialized thread) is inspected as a structure, so its keys are filtered too.
      const trimmed = entry.trim();
      if ((trimmed.startsWith("{") || trimmed.startsWith("[")) && trimmed.length < 200000) {
        try { return traceText(JSON.parse(trimmed)); } catch { /* not JSON: fall through */ }
      }
      return redactCredentials(entry)
        .replace(/data:[^\s"']+/gi, "[data omitted]")
        .replace(/https?:\/\/[^\s"']+/gi, "[URL omitted]");
    }
    return entry;
  });
  return truncateWellFormed(safe ?? "", TRACE_TEXT_LIMIT);
}

type CallIdentity={model:string|null;host:string};
export function recordCall<T>(kind:'mext',requestText:unknown,fn:()=>Promise<T>,describe:(value:T)=>Omit<Details,'fdcId'|'referenceRef'>&{referenceRef:`mext:${string}`},identity?:CallIdentity,timing?:{startedAtMs:number}):Promise<T>;
export function recordCall<T>(kind:Exclude<CallKind,'mext'>,requestText:unknown,fn:()=>Promise<T>,describe?:(value:T)=>Omit<Details,'referenceRef'>,identity?:CallIdentity,timing?:{startedAtMs:number}):Promise<T>;
export async function recordCall<T>(kind: CallKind, requestText: unknown, fn: () => Promise<T>, describe: (value: T) => Details = (value) => ({ text: value }), identity?: CallIdentity, timing?:{startedAtMs:number}): Promise<T> {
  const now=Date.now();
  const started=timing&&Number.isFinite(timing.startedAtMs)&&timing.startedAtMs>=0&&timing.startedAtMs<=now?timing.startedAtMs:now;
  const startedAt = new Date(started).toISOString();
  let details: Details = {};
  let failure: string | null = null;
  try {
    const value = await fn(); details = describe(value); return value;
  } catch (error) {
    const status = typeof (error as { status?: unknown })?.status === "number" ? (error as { status: number }).status : null;
    // Exception bodies can contain credentials or image data. Record category/status only.
    failure = `${error instanceof Error ? error.name : "CallError"}${status === null ? "" : ` (status ${status})`}`;
    throw error;
  } finally {
    try {
      const finite = (value?: number) => typeof value === "number" && Number.isFinite(value) && value >= 0 ? Math.round(value) : null;
      // The write has its own deadline: a stalled trace store must never hold back a finished model call.
      const row = {
        post_id: traceContext.getStore()?.postId ?? null, kind, started_at: startedAt,
        duration_ms: Math.min(2147483647, Date.now() - started),
        input_tokens: finite(details.usage?.input_tokens), output_tokens: finite(details.usage?.output_tokens),
        request_text: traceText(requestText), response_text: details.text === undefined ? null : traceText(details.text),
        fdc_id: finite(details.fdcId ?? undefined), reference_ref:details.referenceRef??null, error: failure,
      };
      const storedRow = {...row,
        model: identity?.model ?? (typeof (requestText as {model?:unknown})?.model === "string" ? (requestText as {model:string}).model : kind === "sam" ? "sam-3.1" : null),
        host: identity?.host ?? "meta",
      };
      const batch = traceContext.getStore()?.traceRows;
      if (batch) { batch.push(storedRow); } else {
      const db=createAdminClient(), deadline=abortSignals.timeout(TRACE_WRITE_TIMEOUT_MS);
      // Rule 5: one insert with every column. A failed write is logged with its code and is not retried in another shape.
      const result=await db.from("model_calls").insert(storedRow).abortSignal(deadline);
      if (result.error) console.error(`Model trace could not be stored: ${result.error.code ?? "unknown"}.`);
      }
    } catch { console.error("Model trace could not be stored."); }
  }
}
