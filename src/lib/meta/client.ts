import {beforeModelRequest} from '@/lib/limits/model-budget';
import {abortSignals} from '@/lib/cancellation';
import { recordCall, type CallKind } from "@/lib/trace/record";
import OpenAI, {APIError} from "openai";
import { ApiError, isRetriable } from "@/lib/worker/errors";
import { workerDeadlineSignal } from "@/lib/worker/budget";

export function abortableDelay(milliseconds:number,signal?:AbortSignal):Promise<void> {
  return new Promise<void>((resolve,reject)=>{
    const abort=()=>{clearTimeout(timer);reject(signal?.reason);};
    const timer=setTimeout(()=>{signal?.removeEventListener("abort",abort);resolve();},milliseconds);
    if(signal?.aborted)abort();
    else signal?.addEventListener("abort",abort,{once:true});
  });
}

// The one fetch wrapper for the Meta Model API (section 4).
// Base URL https://api.meta.ai/v1, header Authorization: Bearer $MODEL_API_KEY.
// Keys stay server-side; nothing here runs in the browser.

// P6: Vercel effective production config.functionTimeout=300 seconds (fluid),
// verified through v13 REST on 2026-10-27.
// Two 30-second calls plus at most 10 seconds waiting fit that duration.
export const TIMEOUT_MS = 30000;
// Busy photo identify responses exceeded 30s after exhausting the small cap.
// Give only that response shape 60s; the worker's absolute deadline still wins.
export const IDENTIFY_TIMEOUT_MS = 60000;
export const MAX_RETRIES = 1;
export const MAX_RETRY_AFTER_S = 10;

export const META_API_BASE_URL = process.env.MODEL_API_BASE_URL || "https://api.meta.ai/v1";

// RT 12-14: one central switch for the analysis model, never an automatic
// fallback. MODEL_PROVIDER=meta (default) or openai picks the host, key and model
// for every /responses call; SAM outline boxes exist only under meta.
export type ModelProvider = "meta" | "openai";
export function modelProvider(): ModelProvider {
  const value = process.env.MODEL_PROVIDER ?? "meta";
  if (value === "meta" || value === "openai") return value;
  throw new Error("Invalid model provider.");
}
export const OPENAI_API_BASE_URL = "https://api.openai.com/v1";
export const openAiModel = () => process.env.OPENAI_MODEL || "gpt-5.4-mini";
/** The active provider's endpoint, key and model; model null keeps the caller's Meta model. */
export function activeModel(): {provider: ModelProvider; base: string; key: string; model: string | null} {
  if (modelProvider() === "openai") {
    const key = process.env.OPENAI_API_KEY;
    if (!key) throw new Error("Model service is not configured.");
    return {provider: "openai", base: OPENAI_API_BASE_URL, key, model: openAiModel()};
  }
  return {provider: "meta", base: META_API_BASE_URL, key: metaApiKey(), model: null};
}

export function metaApiKey(): string {
  const key = process.env.MODEL_API_KEY;
  if (!key) {
    throw new Error("Model service is not configured.");
  }
  return key;
}

export class MetaApiError extends ApiError<number | undefined> {
  readonly code: string | undefined;
  readonly responseBodyReceived: boolean;
  httpStatus?: number;
  transportRetriable?: boolean;

  constructor(status: number | undefined, message: string, code?: string, body?: string) {
    super(status, body ?? "", message);
    this.name = "MetaApiError";
    this.code = code;
    this.responseBodyReceived = body !== undefined;
  }
}

// Only an observed HTTP response or the SDK's actual HTTP error calls this factory.
// Keep #1523's field/range contract; logical retry statuses remain unmarked.
export function httpMetaError(status: number, message: string, code?: string, body?: string): MetaApiError {
  const error = new MetaApiError(status, message, code, body);
  return Number.isInteger(status) && status >= 400 && status <= 599
    ? Object.assign(error, {httpStatus: status}) : error;
}

// Normalize at the provider boundary. Never copy SDK messages, bodies or causes.
export function modelBoundaryError(error: unknown): MetaApiError {
  if (error instanceof MetaApiError) return error;
  const status = error instanceof APIError ? error.status : undefined;
  if (typeof status === "number" && Number.isInteger(status) && status >= 400 && status <= 599)
    return httpMetaError(status, "meta: analysis request failed.");
  return Object.assign(new MetaApiError(undefined, "meta: analysis transport failed."),
    {transportRetriable: isRetriable(error)});
}

export function storedModelFailure(error: MetaApiError): string {
  if (typeof error.httpStatus === "number" && Number.isInteger(error.httpStatus) && error.httpStatus >= 400 && error.httpStatus <= 599) return `meta: analysis request failed with ${error.httpStatus}.`;
  return error.status === undefined ? "meta: analysis request failed (transport)." : "meta: analysis request failed.";
}

function errorCode(payload: unknown): string | undefined {
  if (typeof payload !== "object" || payload === null) return undefined;
  const error = (payload as { error?: unknown }).error;
  if (typeof error === "object" && error !== null) {
    const code = (error as { code?: unknown }).code;
    return typeof code === "string" ? code : undefined;
  }
  return undefined;
}

function retryAfterSeconds(headers: Headers): number | null {
  const millis = headers.get("retry-after-ms")?.trim();
  if (millis && Number.isFinite(Number(millis))) return Math.max(0, Number(millis) / 1000);
  const value = headers.get("retry-after")?.trim();
  if (!value) return null;
  if (Number.isFinite(Number(value))) return Math.max(0, Number(value));
  const date = Date.parse(value);
  return Number.isFinite(date) ? Math.max(0, (date - Date.now()) / 1000) : null;
}

function retryable(status: number): boolean {
  return status === 429 || status >= 500;
}

// Buffer before exposing a response so header and body timeouts share one
// retry boundary. SDK SSE consumers still receive the original event bytes.
async function bufferedResponse(response: Response, headers = response.headers): Promise<Response> {
  const body = response.body === null ? null : await response.arrayBuffer();
  return new Response(body, {status: response.status, statusText: response.statusText, headers});
}

// SDK retries use these same limits. Its documented override header prevents
// the SDK's longer Retry-After allowance from extending the job attempt.
export function createMetaClient(): OpenAI {
  return new OpenAI({ baseURL: META_API_BASE_URL, apiKey: metaApiKey(), timeout: TIMEOUT_MS, maxRetries: MAX_RETRIES,
    fetch: async (input, init) => {
      const signal = workerDeadlineSignal(init?.signal ?? undefined);
      signal?.throwIfAborted();
      await beforeModelRequest();
      const response = await fetch(input, { ...init, signal });
      const wait = retryAfterSeconds(response.headers);
      const headers = new Headers(response.headers);
      const noRetry = !retryable(response.status) || (wait !== null && wait > MAX_RETRY_AFTER_S);
      if (noRetry) headers.set("x-should-retry", "false");
      try { return await bufferedResponse(response, headers); }
      catch (error) {
        // An already known permanent HTTP error must not become a transport
        // retry merely because its diagnostic body stalled.
        if (!response.ok && noRetry) return new Response(null, {status: response.status, headers});
        throw error;
      }
    },
  });
}

export async function fetchWithRetry(url: string, init: RequestInit, timeoutMs: number, key: string, retries = MAX_RETRIES): Promise<Response> {
  const path = new URL(url).pathname;
  const headers = new Headers(init.headers);
  headers.set("Authorization", `Bearer ${key}`);
  const callerSignal = workerDeadlineSignal(init.signal ?? undefined);
  for (let attempt = 0; attempt <= retries; attempt++) {
    let response: Response | undefined;
    const timeout = abortSignals.timeout(timeoutMs);
    const signal = callerSignal ? abortSignals.any([callerSignal, timeout]) : timeout;
    try {
      signal.throwIfAborted();
      await beforeModelRequest();
      response = await fetch(url, { ...init, headers, signal });
      const wait = retryAfterSeconds(response.headers);
      // Retryable error responses can be cancelled immediately below; all
      // success/final bodies must finish within this attempt's timeout.
      const willRetry = !response.ok && attempt < retries && retryable(response.status)
        && (wait === null || wait <= MAX_RETRY_AFTER_S);
      if (!willRetry) response = await bufferedResponse(response);
    } catch (error) {
      if (callerSignal?.aborted) throw error;
      if (response && !response.ok) {
        const wait = retryAfterSeconds(response.headers);
        if (!retryable(response.status) || (wait !== null && wait > MAX_RETRY_AFTER_S))
          throw httpMetaError(response.status, `meta: ${path} failed with ${response.status}.`);
      }
      if (!timeout.aborted && !isRetriable(error)) throw error;
      if (attempt < retries) continue;
      // Preserve the timeout/transport cause for the worker classifier.
      throw error;
    }
    if (response.ok) return response;
    const wait = retryAfterSeconds(response.headers);
    if (attempt < retries && retryable(response.status) && (wait === null || wait <= MAX_RETRY_AFTER_S)) {
      await response.body?.cancel();
      await abortableDelay((wait ?? 0.5) * 1000, callerSignal);
      continue;
    }
    const body = await response.text();
    let code: string | undefined;
    try { code = errorCode(JSON.parse(body)); } catch { /* Non-JSON errors retain their HTTP status. */ }
    throw httpMetaError(response.status, `meta: ${path} failed with ${response.status}.`, code, body);
  }
  throw new MetaApiError(503, "meta: retry limit reached.");
}

export async function metaFetch(path: string, init: RequestInit = {}, timeoutMs = TIMEOUT_MS): Promise<Response> {
  return fetchWithRetry(`${META_API_BASE_URL}${path}`, init, timeoutMs, metaApiKey());
}

export interface ResponseOutput {
  status: string;
  outputText: string | null;
  outputTextPath: string | null;
  refusal: boolean;
  usage: { input_tokens: number; output_tokens: number } | null;
}

// Reads a non-streaming /v1/responses body: status, the first
// type:"output_text" block and where it sits, refusal blocks, usage.
export function readResponseOutput(payload: unknown): ResponseOutput {
  const root =
    typeof payload === "object" && payload !== null
      ? (payload as Record<string, unknown>)
      : {};
  const status = typeof root.status === "string" ? root.status : "unknown";
  const output = Array.isArray(root.output) ? root.output : [];
  let outputText: string | null = null;
  let outputTextPath: string | null = null;
  let refusal = false;
  for (let i = 0; i < output.length; i += 1) {
    const item = output[i] as { type?: unknown; content?: unknown };
    if (item.type === "refusal") refusal = true;
    if (item.type !== "message" || !Array.isArray(item.content)) continue;
    for (let j = 0; j < item.content.length; j += 1) {
      const block = item.content[j] as { type?: unknown; text?: unknown };
      if (block.type === "refusal") refusal = true;
      if (
        outputText === null &&
        block.type === "output_text" &&
        typeof block.text === "string"
      ) {
        outputText = block.text;
        outputTextPath = `output[${i}].content[${j}].text`;
      }
    }
  }
  const usage = root.usage as ResponseOutput["usage"];
  return {
    status,
    outputText,
    outputTextPath,
    refusal,
    usage:
      usage &&
      typeof usage.input_tokens === "number" &&
      typeof usage.output_tokens === "number"
        ? { input_tokens: usage.input_tokens, output_tokens: usage.output_tokens }
        : null,
  };
}

export type CreateResponseOptions = {signal?:AbortSignal; validate?:(out:ResponseOutput)=>void; empty404Retries?:number};

export async function createResponse(
  body: Record<string, unknown>,
  options: CreateResponseOptions = {}
): Promise<ResponseOutput> {
  const format = (body.text as { format?: { name?: string } } | undefined)?.format?.name;
  const kind: CallKind = format === "label" || format === "pack" ? "spark_label" : format === "remainder" ? "spark_remainder" : format === "photo_check" ? "photo_check" : format === "correct" ? "spark_correct" : format === "same_meal" ? "spark_same_meal" : (format === "search" || format === "search_query" || format === "mext_reference") ? "spark_search" : "spark_identify";
  // Configuration is ours; keep it outside the provider-error boundary.
  const active = activeModel();
  // OpenAI keeps Responses objects unless told not to; meal content must not be stored there.
  const sent = active.model ? {...body, model: active.model, store: false} : body;
  // Keep the count first so it survives the bounded request-text trace. Never send it to the provider.
  return recordCall(kind, {empty404_retries: options.empty404Retries ?? 0, ...sent}, async () => {
    let response: Response;
    try {
      response = await fetchWithRetry(`${active.base}/responses`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(sent), signal:options.signal,
      }, format === "identify" ? IDENTIFY_TIMEOUT_MS : TIMEOUT_MS, active.key);
    } catch (error) { throw modelBoundaryError(error); }
    let payload: unknown;
    try { payload = await response.json(); }
    catch { throw new MetaApiError(502, "meta: invalid response JSON."); }
    const out = readResponseOutput(payload);
    options.validate?.(out);
    return out;
  }, (out) => ({ text: out.outputText, usage: out.usage }), {model: typeof sent.model === "string" ? sent.model : null, host: active.provider});
}
