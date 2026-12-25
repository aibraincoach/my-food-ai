import {readReferenceFood} from "@/lib/foods/reference";
import { fdcOutageOpen } from "./outage";
import type { TableRef } from "@/lib/foods/refs";
import {freshFdcCache} from './cache-age';
import {abortSignals} from '@/lib/cancellation';
import {encodeCacheFood,decodeCacheFood} from './cache';
import { foodCategory } from './food-category';
export { foodCategory } from './food-category';
import { recordCall } from "@/lib/trace/record";
// USDA FoodData Central search with a Postgres cache (item 10).
// Base https://api.nal.usda.gov/fdc/v1, api_key query parameter.
// 1,000 requests/hour per IP then 429 plus a one-hour block, hence the
// cache: every query hits fdc_cache first and only misses reach FDC.
// Server-only: reads FDC_API_KEY from the environment.
import type { SupabaseClient } from "@supabase/supabase-js";
import { ApiError, ioError } from "@/lib/worker/errors";
import { portionsFromDetail, declaredPortionsFromDetail, DECLARED_PORTION_FORMAT, type DeclaredPortion, type FoodPortion } from "@/lib/nutrition/units";

import { workerDeadlineSignal } from "@/lib/worker/budget";
import { traceContext } from "@/lib/trace/context";
import { setTimeout as wait } from "node:timers/promises";

/** USDA's data service answered its generic 400 for a valid request: an outage, not a bad query. */
export class FdcUnavailable extends ApiError {
  constructor() { super(503, "", "fdc: unavailable"); this.name = "FdcUnavailable"; }
}

/** A search has no "not found": no match is a 200 with an empty list. So a 404 is the service being down (#1906). */
export function fdcSearchDown(status: number, body: string): boolean {
  return status === 404 || fdcGatewayBadRequest(status, body);
}

/** True only for the gateway's generic 400 body; a validation 400 naming a field stays final. */
export function fdcGatewayBadRequest(status: number, body: string): boolean {
  if (status !== 400) return false;
  try {
    const payload = JSON.parse(body) as { error?: unknown; message?: unknown; field?: unknown; fields?: unknown; errors?: unknown };
    if (!payload || typeof payload !== "object") return false;
    const named = (value: unknown) => value !== null && value !== undefined && !(Array.isArray(value) && value.length === 0) && !(typeof value === "string" && !value.trim());
    if (("field" in payload && named(payload.field)) || ("fields" in payload && named(payload.fields)) || ("errors" in payload && named(payload.errors))) return false;
    const message = typeof payload.message === "string" ? payload.message.trim() : "";
    const error = typeof payload.error === "string" ? payload.error.trim() : "";
    const gateway = /^Invalid request\. Please try again\.?$/i;
    return gateway.test(message) || gateway.test(error);
  } catch { return false; }
}

export class FdcRateLimited extends ApiError {
  readonly retryAt: number;
  constructor(seconds: number) {
    super(429, "", "fdc: food database rate limited.");
    this.name = "FdcRateLimited";
    this.retryAt = Date.now() + Math.max(0, seconds) * 1000;
  }
}

export function fdcRetryAfter(value: string | null, now = Date.now()): number | null {
  if (!value?.trim()) return null;
  const seconds = Number(value);
  if (Number.isFinite(seconds)) return Math.max(0, seconds);
  const date = Date.parse(value);
  return Number.isFinite(date) ? Math.max(0, (date - now) / 1000) : null;
}

/** How long one USDA request may take, its whole answer included. Waits USDA asks for are not part of it. */
export const FDC_REQUEST_MS = 30_000;

/** What one request to USDA cost: its answer time, how it ended, and what we waited before sending it. */
export interface FdcRequest { ms: number; status: number | "timeout" | "failed"; retryAfter?: number; waitedMs?: number }

// At most one in-call retry. Longer waits survive the invocation through the
// durable queue instead of consuming a worker attempt or the serverless budget.
export async function fdcFetch(input: string | URL, init: RequestInit = {}, requests: FdcRequest[] = []): Promise<Response> {
  const signal = workerDeadlineSignal(init.signal ?? undefined);
  let waitedMs: number | undefined;
  for (let attempt = 0; ; attempt++) {
    const limit = abortSignals.scope([], FDC_REQUEST_MS);
    const request = abortSignals.scope(signal ? [signal, limit.signal] : [limit.signal]);
    const started = Date.now();
    const note = (status: FdcRequest["status"], retryAfter?: number | null) => requests.push({
      ms: Date.now() - started, status, ...(retryAfter == null ? {} : { retryAfter }), ...(waitedMs === undefined ? {} : { waitedMs }),
    });
    let response: Response;
    try {
      response = await fetch(input, { ...init, signal: request.signal });
      if (response.status !== 429) {
        // Read the whole answer here, so one limit and one time cover it.
        const body = await response.arrayBuffer();
        note(response.status);
        // An answer that may have no body can't be built with one, not even an empty one.
        return new Response([204, 205, 304].includes(response.status) ? null : body, { status: response.status, headers: response.headers });
      }
    } catch (error) {
      const timedOut = limit.signal.aborted && !signal?.aborted;
      note(timedOut ? "timeout" : "failed");
      init.signal?.throwIfAborted();
      // No answer within the limit is the service being down: the meal waits and is tried again.
      if (timedOut) throw new FdcUnavailable();
      throw ioError("fdc: food database request failed.", error);
    } finally { request.dispose(); limit.dispose(); }
    const seconds = fdcRetryAfter(response.headers.get("retry-after"));
    note(429, seconds);
    if (seconds === null) {
      // A missing/invalid hint still represents rate limiting, not a failed
      // analysis attempt. Use a conservative durable default, without waiting
      // a full minute inside this invocation.
      await response.body?.cancel().catch(() => {});
      throw new FdcRateLimited(60);
    }
    const limited = new FdcRateLimited(seconds);
    await response.body?.cancel().catch(() => {});
    const available = (traceContext.getStore()?.deadlineAt ?? Infinity) - Date.now();
    if (attempt > 0 || seconds > 60 || seconds * 1000 + 5000 > available) throw limited;
    const waitStarted = Date.now();
    try { await wait(Math.ceil(seconds * 1000), undefined, { signal }); }
    catch { throw limited; }
    waitedMs = Date.now() - waitStarted;
  }
}

const FDC_BASE_URL = "https://api.nal.usda.gov/fdc/v1";
// Cache the broad plus strict-generic candidate protocol, including USDA aliases.
export const FDC_SEARCH_CACHE_KIND = "fdc-search-v4";
export const FDC_SEARCH_PAGE_SIZE = 30;
export const FDC_SEARCH_DATA_TYPES = ["Foundation", "SR Legacy", "Survey (FNDDS)", "Branded"];

export const FDC_GENERIC_DATA_TYPES = ["Foundation", "SR Legacy", "Survey (FNDDS)"];
// Build operators ourselves: user punctuation and supplied +/- cannot alter USDA syntax.
export function strictGenericQuery(query: string): string | null {
  const words = [...new Set(query.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [])];
  return words.length && words.length <= 32 ? words.map(word => `+${word}`).join(" ") : null;
}

export interface FdcNutrient {
  nutrientId: number;
  nutrientName: string;
  unitName: string;
  value: number;
}

export interface FdcFood {
  fdcId: number;
  /** Set when the record is from a table outside USDA; `fdcId` is then 0. */
  sourceRef?: TableRef;
  description: string;
  dataType: string;
  foodNutrients: FdcNutrient[];
  /** Nutrients the publisher found only a trace of, or didn't measure. They have no number. */
  nutrientMarks?: {nutrientId: number; nutrientName: string; unitName: string; marker: 'trace' | 'not_measured'}[];
  additionalDescriptions?: string;
  householdServingFullText?:string;
  servingSize?: number;
  servingSizeUnit?: string;
  foodCategory?: string;
  brandOwner?: string;
  /** The name on the pack, when it isn't the owner's: Lay's belongs to Frito-Lay. */
  brandName?: string;
  // Gram weights the food states for cups and pieces (detail lookups only).
  portions?: FoodPortion[];
  declaredPortions?:DeclaredPortion[];
  // Set only when the numbers come from a similar food, not an exact reference.
  approximation?: {kind: "closest" | "estimate"; basis: string};
}

// Trace references only: the cache and nutrition rows hold the food data.
export function foodSearchTrace(foods:FdcFood[]) {
 return {ids:foods.map(food=>food.fdcId)};
}

function fdcApiKey(): string {
  const key = process.env.FDC_API_KEY;
  if (!key) {
    throw new Error("fdc: FDC_API_KEY is not set.");
  }
  return key;
}

function normalizeQuery(query: string): string {
  return query.trim().toLowerCase();
}


function asFoods(payload: unknown): FdcFood[] {
  if (typeof payload !== "object" || payload === null) throw new ApiError(502, "", "fdc: search failed with 502.");
  const foods = (payload as { foods?: unknown }).foods;
  if (!Array.isArray(foods)) throw new ApiError(502, "", "fdc: search failed with 502.");
  const out: FdcFood[] = [];
  for (const entry of foods) {
    if (typeof entry !== "object" || entry === null) continue;
    const food = entry as Record<string, unknown>;
    if (
      typeof food.fdcId !== "number" ||
      typeof food.description !== "string" ||
      typeof food.dataType !== "string" ||
      !Array.isArray(food.foodNutrients)
    ) {
      continue;
    }
    const nutrients: FdcNutrient[] = [];
    for (const raw of food.foodNutrients as unknown[]) {
      if (typeof raw !== "object" || raw === null) continue;
      const nutrient = raw as Record<string, unknown>;
      if (
        typeof nutrient.nutrientId !== "number" ||
        typeof nutrient.nutrientName !== "string" ||
        typeof nutrient.unitName !== "string" ||
        typeof nutrient.value !== "number"
      ) {
        continue;
      }
      nutrients.push({
        nutrientId: nutrient.nutrientId,
        nutrientName: nutrient.nutrientName,
        unitName: nutrient.unitName,
        value: nutrient.value,
      });
    }
    out.push({
      fdcId: food.fdcId,
      description: food.description,
      additionalDescriptions: typeof food.additionalDescriptions === "string" ? food.additionalDescriptions : undefined,
      dataType: food.dataType,
      foodNutrients: nutrients,
      foodCategory: foodCategory(food),
      brandOwner: typeof food.brandOwner === "string" ? food.brandOwner : undefined,
      ...(typeof food.brandName === "string" && food.brandName.trim() ? { brandName: food.brandName } : {}),
      ...(typeof food.householdServingFullText==='string'?{householdServingFullText:food.householdServingFullText}:{}),
      servingSize:
        typeof food.servingSize === "number" ? food.servingSize : undefined,
      servingSizeUnit:
        typeof food.servingSizeUnit === "string"
          ? food.servingSizeUnit
          : undefined,
    });
  }
  return out;
}

// Cache first; on a miss POST /foods/search and store the raw response.
// Share the provider pair, not caller traces or cache reads. Distinct cancellation
// scopes do not inherit another job's timeout or cancellation.
type SharedSearch = { foods: Promise<[FdcFood[], FdcFood[]]>; requests: { all: FdcRequest[]; generic: FdcRequest[] } };
const inFlightSearches = new Map<string, SharedSearch>();
const signalIds = new WeakMap<AbortSignal, number>();
let nextSignalId = 0;
function sharedSearchCandidates(query: string, signal?: AbortSignal): SharedSearch & { shared: boolean } {
  if (signal && !signalIds.has(signal)) signalIds.set(signal, ++nextSignalId);
  const key = JSON.stringify([normalizeQuery(query), fdcApiKey(), traceContext.getStore()?.deadlineAt ?? null, signal ? signalIds.get(signal) : null]);
  const existing = inFlightSearches.get(key);
  if (existing) return { ...existing, shared: true };
  const requests: SharedSearch["requests"] = { all: [], generic: [] };
  const pending = (async (): Promise<[FdcFood[], FdcFood[]]> => {
    const params = new URLSearchParams({ api_key: fdcApiKey() });
    const fetchCandidates = async (searchQuery: string, dataType: string[], log: FdcRequest[]) => {
      const response = await fdcFetch(`${FDC_BASE_URL}/foods/search?${params.toString()}`, {
        method: "POST", headers: {"Content-Type":"application/json"},
        body: JSON.stringify({query:searchQuery,dataType,pageSize:FDC_SEARCH_PAGE_SIZE}), signal,
      }, log);
      if (!response.ok) {
        const body = await response.text();
        if (fdcSearchDown(response.status, body)) throw new FdcUnavailable();
        throw new ApiError(response.status, body, `fdc: search failed with ${response.status}.`);
      }
      try { return asFoods(await response.json()); }
      catch (error) {
        if (error instanceof SyntaxError) throw new ApiError(502, "", "fdc: search failed with 502.");
        throw error;
      }
    };
    const strict = strictGenericQuery(query);
    return Promise.all([fetchCandidates(query.trim(), FDC_SEARCH_DATA_TYPES, requests.all), strict ? fetchCandidates(strict, FDC_GENERIC_DATA_TYPES, requests.generic) : Promise.resolve([])]);
  })();
  const search = { foods: pending, requests };
  inFlightSearches.set(key, search);
  void pending.finally(() => { if (inFlightSearches.get(key) === search) inFlightSearches.delete(key); }).catch(() => {});
  return { ...search, shared: false };
}

// Throws on transport errors and on FDC 429/5xx (requeueable); a 400
// fails at once.
export async function searchFoods(
  admin: SupabaseClient,
  query: string,
  signal?: AbortSignal
): Promise<FdcFood[]> {
  const normalized = normalizeQuery(query);
  const key = `${FDC_SEARCH_CACHE_KIND}:${normalized}`;
  const readCache = async (cacheKey: string) => {
    const request=admin.from("fdc_cache").select("response,fetched_at").eq("query",cacheKey);
    const {data,error,status}=await (signal?request.abortSignal(signal):request).maybeSingle<{response:unknown;fetched_at:unknown}>();
    if(error)throw ioError("Food cache could not be read.",error,status);
    return data&&freshFdcCache(data.fetched_at)?data.response:undefined;
  };
  const cached = await readCache(key) as {kind?:unknown;query?:unknown;payload?:{foods?:unknown}} | undefined;
  let cacheDecodeMiss = false;
  if (cached?.kind === FDC_SEARCH_CACHE_KIND && cached.query === normalized && Array.isArray(cached.payload?.foods)) {
    try {
      return cached.payload.foods.map(decodeCacheFood);
    } catch {
      cacheDecodeMiss = true;
    }
  }
  // Earlier caches lack strict generic candidates and aliases; never reuse them.
  // The request times are filled in while the search runs. They come before the query, which may be long enough to be cut.
  const call: Record<string, unknown> = { source:"network", ...(cacheDecodeMiss ? {reason:"cache_decode_miss"} : {}), requests: undefined, query };
  return recordCall("fdc", call, async () => {
  const search = sharedSearchCandidates(query, signal);
  // Lookups that share one search show the same requests, so the later ones say so.
  call.requests = search.shared ? { shared: true, ...search.requests } : search.requests;
  const [broad, generic] = await search.foods;
  // Broad ordering and every broad identity survive; strict generic hits add coverage.
  const merged = new Map(broad.map(food => [food.fdcId, food]));
  for (const food of generic) {
    const existing = merged.get(food.fdcId);
    merged.set(food.fdcId, existing ? {...existing, additionalDescriptions:existing.additionalDescriptions ?? food.additionalDescriptions} : food);
  }
  const payload = {foods:[...merged.values()]};
  const cacheWrite = admin.from("fdc_cache").upsert(
    { query: key, fetched_at:new Date().toISOString(), response: {kind:FDC_SEARCH_CACHE_KIND,query:normalized,payload:{foods:payload.foods.map(encodeCacheFood)}} },
    { onConflict: "query" }
  );
  await (signal ? cacheWrite.abortSignal(signal) : cacheWrite);
  return asFoods(payload);
  }, (foods) => ({ text: {source:"network",...foodSearchTrace(foods)} }));
}

// The full USDA detail shape carries nutrient.id/name/unitName and amount.
// https://fdc.nal.usda.gov/api-guide/ — GET /food/{fdcId}, format=full.
export function parseFoodDetail(payload: unknown, expectedId: number): FdcFood {
  const food = payload as Record<string, unknown> | null;
  if (!food || food.fdcId !== expectedId || typeof food.description !== "string"
    || typeof food.dataType !== "string" || !Array.isArray(food.foodNutrients)) throw new ApiError(502, "", "fdc: invalid food detail.");
  const nutrients: FdcNutrient[] = [];
  for (const raw of food.foodNutrients) {
    if (!raw || typeof raw !== "object") continue;
    const row = raw as Record<string, unknown>;
    const nutrient = row.nutrient as Record<string, unknown> | undefined;
    if (nutrient && typeof nutrient.id === "number" && typeof nutrient.name === "string"
      && typeof nutrient.unitName === "string" && typeof row.amount === "number" && Number.isFinite(row.amount)) {
      nutrients.push({nutrientId: nutrient.id, nutrientName: nutrient.name, unitName: nutrient.unitName, value: row.amount});
    }
  }
  return {fdcId: expectedId, description: food.description, additionalDescriptions:typeof food.additionalDescriptions === "string" ? food.additionalDescriptions : undefined, dataType: food.dataType, foodNutrients: nutrients,
    foodCategory: foodCategory(food),
    servingSize: typeof food.servingSize === "number" ? food.servingSize : undefined,
    servingSizeUnit: typeof food.servingSizeUnit === "string" ? food.servingSizeUnit : undefined,
    ...(typeof food.householdServingFullText==='string'?{householdServingFullText:food.householdServingFullText}:{}),
    portions: portionsFromDetail(payload),declaredPortions:declaredPortionsFromDetail(payload)};
}

export async function getFoodById(admin: SupabaseClient, id: number, signal?:AbortSignal,options:{requireDeclaredPortions?:boolean}={}): Promise<FdcFood> {
  if (!Number.isSafeInteger(id) || id <= 0) throw new Error("fdc: invalid retained food identity.");
  const key = `fdc-detail-v2:${id}`;
  const cacheQuery=admin.from("fdc_cache").select("response,fetched_at").eq("query",key);
  if(signal)cacheQuery.abortSignal(signal);
  const {data:cached,error,status}=await cacheQuery.maybeSingle();
  if (error) throw ioError("Retained food cache could not be read.", error, status);
  if (cached&&freshFdcCache(cached.fetched_at)) {
    const entry=cached.response as {kind?:unknown;fdcId?:unknown;payload?:unknown;declaredPortionFormat?:unknown};
    try {
      if(entry?.kind==='fdc-detail-v2'&&entry.fdcId===id){
        const food=decodeCacheFood(entry.payload);
        if(food.fdcId!==id)throw Error("Invalid USDA cache identity");
        if(!options.requireDeclaredPortions||(entry.declaredPortionFormat===DECLARED_PORTION_FORMAT&&Array.isArray(food.declaredPortions)))return food;
      }
    } catch { /* An invalid typed cache entry is a miss; fetch and replace it from USDA. */ }
  }
  // Only packaged foods and withdrawn records still need USDA's answer.
  const own=await readReferenceFood(admin,String(id),signal);
  if(own)return own;
  const requests: FdcRequest[] = [];
  return recordCall("fdc", { fdcId: id, source:"network", requests }, async () => {
  const params = new URLSearchParams({format: "full", api_key: fdcApiKey()});
  const response = await fdcFetch(`${FDC_BASE_URL}/food/${id}?${params}`, {signal}, requests);
  if (!response.ok) {
    const body = await response.text();
    // A food id answers 404 when it was withdrawn, and also while the service is down (seen Dec 20).
    if (fdcGatewayBadRequest(response.status, body) || response.status === 404 && await fdcOutageOpen(admin)) throw new FdcUnavailable();
    throw new ApiError(response.status, body, "fdc: retained food could not be loaded.");
  }
  const payload: unknown = await response.json();
  const food = parseFoodDetail(payload, id);
  const save=admin.from("fdc_cache").upsert({query:key,fetched_at:new Date().toISOString(),response:{kind:"fdc-detail-v2",fdcId:id,declaredPortionFormat:DECLARED_PORTION_FORMAT,payload:encodeCacheFood(food)}},{onConflict:"query"});
  if(signal)save.abortSignal(signal);
  const {error:saveError,status:saveStatus}=await save;
  if (saveError) throw ioError("Retained food cache could not be saved.", saveError, saveStatus);
  return food;
  }, (food) => ({ text: {id:food.fdcId}, fdcId: food.fdcId }));
}
