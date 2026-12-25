import {clockIn} from "@/lib/time/zone-rules";
import {abortSignals} from '@/lib/cancellation';
import {CaptureFailureError} from '@/lib/posts/capture-failure';
import {localDateStart} from '@/lib/search/dates';
import {visibleDrinkRows,withAlcoholNutrition,type DrinkRow} from '@/lib/intake/hydration';
import type { SupabaseClient } from "@supabase/supabase-js";
import { groupIntakeByDay, emptyIntake, type IntakeTotals } from "@/lib/intake/intake";
import { viewerPhotoUrl } from "@/lib/posts/feed-photo-url";
import { CURRENT_ITEM_COLUMNS, CURRENT_NUTRITION_BASE_COLUMNS, mapCurrentItems, requireStoredNutrition, nutritionNumber, hasNutrientTrace, sumNutrition, type CurrentItem, type MealTotals, type NutritionRow } from "@/lib/nutrition/totals";
import { readMedEntries, readMonthMedCounts } from "@/lib/meds/store";
import type { MedEntry } from "@/lib/meds/meds";
import { readMealGroupLinks } from "@/lib/meal-groups/reads";
import { dayWaitCause, fdcWaitCause, type FdcWaitCause } from "./fdc-wait";

export interface DayPost { id: string; caption: string; eatenAt: string; photoUrl: string | null; items: CurrentItem[]; totals: MealTotals; group?: { id: string; postIds: string[] } }
// A meal still being analysed or waiting for a reply, listed on the day page with its cause.
export interface DayWaitingMeal { id: string; name: string; eatenAt: string; cause: FdcWaitCause | null }
// pending: meals of that day still being analysed or waiting for a reply; waiting lists them and cause is the day's database cause.
export interface LoggedDay { date: string; posts: DayPost[]; totals: MealTotals; intake: IntakeTotals | null; pending: number; waiting?: DayWaitingMeal[]; cause?: FdcWaitCause | null; entries?: MedEntry[] }
function waitingMeal(row: {id: string; caption?: string | null; eaten_at: string; fail_reason?: string | null; current_post_items?: {name?: string | null}[] | null}): DayWaitingMeal {
  const itemName = (row.current_post_items ?? []).map(item => item.name?.trim()).find(Boolean);
  const caption = (row.caption ?? "").split(/\r?\n/).map(line => line.trim()).find(Boolean);
  return { id: row.id, name: itemName || caption || "", eatenAt: row.eaten_at, cause: fdcWaitCause(row.fail_reason) };
}
export function validZone(zone?: string | null): string {
  try { if (zone) { zone = decodeURIComponent(zone); new Intl.DateTimeFormat("en", { timeZone: zone }); return zone; } } catch {}
  return "UTC";
}
// A time zone that came from the UTC fallback is not the reader's choice: only a zone from the
// query string or the cookie is carried in links, so the browser's zone can still replace the fallback.
export function withZone(path: string, zone: string, known: boolean): string {
  return known ? `${path}${path.includes("?") ? "&" : "?"}tz=${encodeURIComponent(zone)}` : path;
}
export function dateInZone(value: string | Date, zone: string): string {
  const clock = clockIn(new Date(value), zone);
  const parts = new Intl.DateTimeFormat("en", { timeZone: clock.timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(clock.value);
  const get = (type: string) => parts.find((part) => part.type === type)!.value;
  return `${get("year")}-${get("month")}-${get("day")}`;
}
export function shiftDay(date: string, offset: number): string {
  const value = new Date(`${date}T12:00:00Z`); value.setUTCDate(value.getUTCDate() + offset);
  return value.toISOString().slice(0, 10);
}
// Date.UTC reads years 0-99 as 19xx, so only 2000-2999 are supported.
export function validMonth(month: string | undefined): month is string {
  return typeof month === "string" && /^2\d{3}-(0[1-9]|1[0-2])$/.test(month);
}
export function validDate(date: string): boolean {
  return /^2\d{3}-\d{2}-\d{2}$/.test(date) && Number.isFinite(Date.parse(`${date}T12:00:00Z`)) && new Date(`${date}T12:00:00Z`).toISOString().slice(0, 10) === date;
}

// Calendar grouping is equivalent to (eaten_at AT TIME ZONE zone)::date,
// using IANA Intl conversion before grouping, including DST transitions.
// Session-client reads keep both post and current-item RLS in force.
export async function getDays(supabase: SupabaseClient, userId: string, zone: string, from: string, through: string): Promise<LoggedDay[]> {
  const groups = new Map<string, LoggedDay>();
  // Exact local-day boundaries share Search's DST-aware conversion. Today's
  // meals must not overlap the preceding-day nutrition query.
  const lower = localDateStart(from, zone);
  const upper = localDateStart(shiftDay(through, 1), zone);
  for (let offset = 0; ; offset += 100) {
    const { data, error } = await supabase.from("posts")
      .select(`id,caption,eaten_at,visibility,status,fail_reason,post_media(id,storage_path,position,photo_secret),current_post_items(${CURRENT_ITEM_COLUMNS},created_at,item_nutrition(${CURRENT_NUTRITION_BASE_COLUMNS}))`).is("deleted_at", null)
      .eq("user_id", userId).in("status", LOGGED_STATUSES).gte("eaten_at", lower).lt("eaten_at", upper)
      .eq("post_media.kind", "photo").order("position", { referencedTable: "post_media", ascending: true })
      .limit(1, { referencedTable: "post_media" })
      .order("created_at", { referencedTable: "current_post_items", ascending: true })
      .order("eaten_at", { ascending: true }).order("id", { ascending: true }).range(offset, offset + 99);
    if (error) throw new Error("Days could not be loaded.");
    for (const row of data ?? []) {
      const date = dateInZone(row.eaten_at, zone);
      if (date < from || date > through) continue;
      if (!countsAsPost(row.status)) {
        const meal = waitingMeal(row);
        const day = groups.get(date);
        if (day) { day.pending++; (day.waiting ??= []).push(meal); }
        else groups.set(date, { date, posts: [], totals: sumNutrition([]), intake: emptyIntake(), pending: 1, waiting: [meal], cause: meal.cause });
        continue;
      }
      // Use the shared current-item mapper, including unknown nutrition and
      // consumed-portion normalization; retain every item field and its order.
      const items = mapCurrentItems((row.current_post_items ?? []).map(({created_at: _created, ...item}) => {
        void _created;
        return item;
      }) as Parameters<typeof mapCurrentItems>[0],{withResolution:false});
      const post: DayPost = { id: row.id, caption: row.caption, eatenAt: row.eaten_at, photoUrl: null, items, totals: sumNutrition(items) };
      const shot = row.post_media?.[0] as {id?: string; storage_path?: string; photo_secret?: string | null} | undefined;
      const path = shot?.storage_path;
      // Photo identities use stable serving routes; result cards render from facts.
      // Days reads only the signed-in person's own meals, so the reader is the poster.
      if (shot?.id && path && !path.endsWith("/card.png")) post.photoUrl = viewerPhotoUrl({owner:userId,viewer:userId,post:row.id,media:shot.id,audience:row.visibility,secret:shot.photo_secret,publicWidth:640});
      
      const day = groups.get(date);
      if (day) { day.totals = day.posts.length ? sumNutrition([day.totals, post.totals]) : post.totals; day.posts.push(post); }
      else groups.set(date, { date, posts: [post], totals: post.totals, intake: emptyIntake(), pending: 0, waiting: [], cause: null });
    }
    if ((data?.length ?? 0) < 100) break;
  }
  // #1810: a group shows once in the day list, as its first photo's post with
  // every photo's foods; day totals above already include every photo.
  {
    const allIds = [...groups.values()].flatMap(day => day.posts.map(post => post.id));
    const links = await readMealGroupLinks(supabase, allIds);
    if (links.size) {
      const byId = new Map<string, DayPost>();
      for (const day of groups.values()) for (const post of day.posts) byId.set(post.id, post);
      const seen = new Set<string>();
      for (const day of groups.values()) {
        const next: DayPost[] = [];
        for (const post of day.posts) {
          const link = links.get(post.id);
          if (!link) { next.push(post); continue; }
          const representativeId = link.postIds.find(id => byId.has(id)) ?? link.postIds[0];
          if (seen.has(representativeId)) continue;
          if (post.id !== representativeId) continue;
          seen.add(representativeId);
          const members = link.postIds.map(id => byId.get(id)).filter((member): member is DayPost => Boolean(member));
          if (members.length < 2) { next.push(post); continue; }
          const representative = members.find(member => member.id === representativeId) ?? members[0];
          const items = members.flatMap(member => member.items);
          next.push({
            ...representative,
            caption: members.find(member => member.caption?.trim())?.caption ?? "",
            items,
            totals: sumNutrition(items),
            photoUrl: representative.photoUrl ?? members.find(member => member.photoUrl)?.photoUrl ?? null,
            group: { id: link.groupId, postIds: link.postIds },
          });
        }
        day.posts = next;
      }
    }
  }
  // Water and caffeine appear on their day, including a day with no meal (never a target).
  {
    // Every row, in a fixed order, a page at a time: a capped response must never pass for the full total.
    const intake: Pick<DrinkRow,'kind'|'amount'|'logged_at'|'post_id'|'post_item_id'>[] = [];
    let intakeError = false;
    for (let offset = 0; ; offset += 1000) {
      const { data, error } = await supabase.from("intake_logs").select("kind,amount,logged_at,post_id,post_item_id")
        .eq("user_id", userId).gte("logged_at", lower).lt("logged_at", upper)
        .order("logged_at", { ascending: true }).order("id", { ascending: true }).range(offset, offset + 999);
      if (error) { intakeError = true; break; }
      intake.push(...((data ?? []) as typeof intake));
      if ((data?.length ?? 0) < 1000) break;
    }
    if (intakeError) {
      // None of the paginated intake is trustworthy when any page fails.
      // Represent even an otherwise empty requested day so callers cannot
      // mistake a failed read for their successful-empty fallback.
      for (let date = from; date <= through; date = shiftDay(date, 1)) {
        const day = groups.get(date);
        if (day) day.intake = null;
        else groups.set(date, {date, posts: [], totals: sumNutrition([]), intake: null, pending: 0});
      }
    } else {
      // The feed's rule: an alcoholic drink's own caffeine (a rum and cola) counts toward the day.
      const byDay = groupIntakeByDay(await withAlcoholNutrition(supabase,await visibleDrinkRows(supabase,userId,intake)), (instant) => dateInZone(instant, zone));
      for (const [date, totals] of byDay) {
        if (date < from || date > through) continue;
        const day = groups.get(date);
        if (day) day.intake = totals;
        else groups.set(date, {date, posts: [], totals: sumNutrition([]), intake: totals, pending: 0});
      }
    }
  }
  // Meds & vitamins entries belong to the same local day as meals, in the
  // person's time zone. They never change kcal, meal counts or pending counts.
  {
    const meds = await readMedEntries(supabase, userId, from, through, zone);
    for (const [date, entries] of meds) {
      const day = groups.get(date);
      if (day) day.entries = entries;
      else groups.set(date, { date, posts: [], totals: sumNutrition([]), intake: emptyIntake(), pending: 0, entries });
    }
    for (const day of groups.values()) day.entries ??= [];
  }
  for (const day of groups.values()) {
    day.waiting ??= [];
    day.cause = dayWaitCause(day.waiting.map(meal => meal.cause));
  }
  return [...groups.values()].sort((a, b) => a.date.localeCompare(b.date));
}

// A day is logged as soon as a meal was posted for it, even while it is still being analysed or waiting for a reply
// (only a failed meal does not count); the story and totals still show ready meals only.
export const LOGGED_STATUSES = ["ready", "queued", "processing", "needs_input"];
// The one counting rule for Days: a ready meal is a post; every other logged meal is "not finished".
// The calendar cell (getMonthSummary), the day summary (getDays) and Home's day circles (getDayTotals) all use it.
export function countsAsPost(status: string): boolean { return status === "ready"; }

// Home's bubbles only need which local days have a logged meal: no items,
// nutrition or photos, so an optional read cannot hide the strip.
export async function getLoggedDates(supabase: SupabaseClient, userId: string, zone: string, from: string, through: string): Promise<{ date: string }[]> {
  const dates = new Set<string>();
  const lower = localDateStart(from, zone);
  const upper = localDateStart(shiftDay(through, 1), zone);
  for (let offset = 0; ; offset += 100) {
    const { data, error } = await supabase.from("posts").select("id,eaten_at").is("deleted_at", null)
      .eq("user_id", userId).in("status", LOGGED_STATUSES).gte("eaten_at", lower).lt("eaten_at", upper)
      .order("eaten_at", { ascending: true }).order("id", { ascending: true }).range(offset, offset + 99);
    if (error) throw new Error("Days could not be loaded.");
    for (const row of data ?? []) {
      const date = dateInZone(row.eaten_at, zone);
      if (date >= from && date <= through) dates.add(date);
    }
    if ((data?.length ?? 0) < 100) break;
  }
  return [...dates].sort().map((date) => ({ date }));
}

export interface DayPostReceipt { id: string; eatenAt: string; kcal: number; missing: string[]; known: number; trace?:string[];traceOnly?:true }
export interface FeedDayTotal { day: string; kcal: number | null; ready: boolean; pending?: number; cause?: FdcWaitCause | null; missing?:string[]; known?:number;trace?:string[];traceOnly?:true; posts?: DayPostReceipt[] }
// A compact contribution receipt from the same owner/RLS read as the total.
// It lets discovery recognize an older meal already included by SSR.
export function dayPostReceipt(id: string, eatenAt: string, items: {name:string;calories:import('@/lib/nutrition/totals').Numeric;micronutrients?:unknown}[]): DayPostReceipt {
  const receipt: DayPostReceipt = {id,eatenAt,kcal:0,missing:[],known:0};
  for (const item of items) {
    const value=nutritionNumber(item.calories);
    if(value===null&&hasNutrientTrace(item.micronutrients,1008)){const before=receipt.known;receipt.known++;(receipt.trace??=[]).push(item.name);if(before===0||receipt.traceOnly)receipt.traceOnly=true;}
    else if(value===null)receipt.missing.push(item.name);else{receipt.kcal+=value;receipt.known++;delete receipt.traceOnly;}
  }
  receipt.missing=[...new Set(receipt.missing)].sort();if(receipt.trace)receipt.trace=[...new Set(receipt.trace)].sort();return receipt;
}

// One day circle's total from that day's ready meals, in eaten order. getDayTotals uses it
// for every day it reads, and readToday (home-today.ts) for today, so the rule lives once.
export function dayTotalFromMeals(day: string, meals: {id:string;eatenAt:string;items:{name:string;calories:import('@/lib/nutrition/totals').Numeric;micronutrients?:unknown}[]}[], waiting: {cause?: FdcWaitCause | null}[] = []):FeedDayTotal {
 let kcal=0,known=0,measured=0;const omitted:string[]=[],traces:string[]=[];
 for(const meal of meals)for(const item of meal.items){
  const value=nutritionNumber(item.calories);
  if(value===null&&hasNutrientTrace(item.micronutrients,1008)){known++;traces.push(item.name);}
  else if(value===null)omitted.push(item.name);else{kcal+=value;known++;measured++;}
 }
 const missing=[...new Set(omitted)],trace=[...new Set(traces)];
 return {day,kcal:known===0&&missing.length?null:kcal,ready:meals.length>0,pending:waiting.length,cause:dayWaitCause(waiting.map(entry=>entry.cause)),missing,known,posts:meals.map(meal=>dayPostReceipt(meal.id,meal.eatenAt,meal.items)),
  ...(trace.length?{trace,...(!measured?{traceOnly:true as const}:{})}:{})};
}

// Read all current nutrition for the touched days together, never one query per card.
// The relationships are inferred from the view's underlying post_items foreign keys.
export async function getDayTotals(db: SupabaseClient, userId: string, zone: string, dates: string[]): Promise<FeedDayTotal[]> {
  const wanted = [...new Set(dates)].sort();
  if (!wanted.length) return [];
  const groups = new Map(wanted.map(day => [day, { day, meals: [] as {id: string; eatenAt: string; items: {name: string; calories: number | null;micronutrients?:unknown}[]}[], waiting: [] as {cause: FdcWaitCause | null}[] }]));
  // Group contiguous requested days only; widely separated card events must
  // not rescan every meal between the two days.
  const windows: {from: string; through: string}[] = [];
  for (const day of wanted) {
    const last = windows.at(-1);
    if (last && shiftDay(last.through, 1) === day) last.through = day;
    else windows.push({from: day, through: day});
  }
  for (const window of windows) {
  const lower = localDateStart(window.from, zone);
  const upper = localDateStart(shiftDay(window.through, 1), zone);
  for (let offset = 0; ; offset += 1000) {
    const { data, error } = await db.from('posts')
      .select('id,eaten_at,status,fail_reason,current_post_items(name,portion_grams,item_nutrition(post_item_id,calories,protein_g,carbs_g,fat_g,fibre_g,sugar_g,sodium_mg,micronutrients,source_ref))').is("deleted_at", null)
      .eq('user_id', userId).in('status', LOGGED_STATUSES)
      .gte('eaten_at', lower).lt('eaten_at', upper).order('eaten_at').order('id').range(offset, offset + 999).abortSignal(abortSignals.timeout(8000));
    if (error) throw new Error('Day totals could not be loaded.');
    for (const row of data ?? []) {
      const group = groups.get(dateInZone(row.eaten_at, zone));
      if (!group || group.day < window.from || group.day > window.through) continue;
      if (!countsAsPost(row.status)) { group.waiting.push({cause: fdcWaitCause(row.fail_reason)}); continue; }
      const contributions: {name:string;calories:number|null;micronutrients?:unknown}[]=[];
      for (const item of row.current_post_items ?? []) {
        const nutrients = Array.isArray(item.item_nutrition) ? item.item_nutrition : [item.item_nutrition];
        const nutrition = nutrients[0];
        const value = nutrition ? requireStoredNutrition(nutrition as NutritionRow).calories : null;
        contributions.push({name:item.name,calories:nutritionNumber(value),...(nutrition?{micronutrients:nutrition.micronutrients}:{})});
      }
      group.meals.push({id: row.id, eatenAt: row.eaten_at, items: contributions});
    }
    if ((data?.length ?? 0) < 1000) break;
  }
  }
  return [...groups.values()].map(group => dayTotalFromMeals(group.day, group.meals, group.waiting));
}

export interface MonthDay { intake?: boolean; meds?: number; day: string; kcal: number | null; posts: number; pending: number; cause?: FdcWaitCause | null; ready: boolean; missing?:string[]; known?:number;trace?:string[];traceOnly?:true }
export interface MonthSummary { days: MonthDay[]; posted: number }
export class MonthIntakeError extends CaptureFailureError {
  constructor(readonly month: string, readonly summary: MonthSummary) {
    super({code:"monthlyDrinksLoadFailed"});
    this.name = "MonthIntakeError";
  }
}
export function shiftMonth(month: string, offset: number): string {
  const date = new Date(`${month}-01T12:00:00Z`);
  date.setUTCMonth(date.getUTCMonth() + offset);
  return date.toISOString().slice(0, 7);
}
export async function getEarliestPostDate(supabase: SupabaseClient, userId: string, zone: string): Promise<string | null> {
  const { data, error } = await supabase.from("posts").select("eaten_at").is("deleted_at", null).eq("user_id", userId)
    .order("eaten_at", { ascending: true }).order("id", { ascending: true }).limit(1).maybeSingle();
  if (error) throw new Error("The first posted day could not be read.");
  return data ? dateInZone(data.eaten_at, zone) : null;
}

// Month grids need no photos, signed URLs or per-post requests. Read current
// nutrition in the same paginated query as posts and group by the local day.
export async function getMonthSummary(supabase: SupabaseClient, userId: string, zone: string, month: string): Promise<MonthSummary> {
  if (!validMonth(month)) throw new Error("Invalid month.");
  const from = `${month}-01`, through = shiftDay(`${shiftMonth(month, 1)}-01`, -1);
  const groups = new Map<string, MonthDay>();
  for (let offset = 0; ; offset += 100) {
    const { data, error } = await supabase.from("posts")
      .select("id,eaten_at,status,fail_reason,current_post_items(id,name,portion_grams,item_nutrition(post_item_id,calories,protein_g,carbs_g,fat_g,fibre_g,sugar_g,sodium_mg,micronutrients,source_ref))").is("deleted_at", null)
      .eq("user_id", userId).in("status", LOGGED_STATUSES)
      .gte("eaten_at", `${shiftDay(from, -1)}T00:00:00Z`).lt("eaten_at", `${shiftDay(through, 2)}T00:00:00Z`)
      .order("eaten_at", { ascending: true }).order("id", { ascending: true }).range(offset, offset + 99);
    if (error) throw new Error("The month's posted days could not be loaded.");
    for (const row of data ?? []) {
      const date = dateInZone(row.eaten_at, zone);
      if (date < from || date > through) continue;
      const day = groups.get(date) ?? { day: date, kcal: 0, posts: 0, pending: 0, cause: null, ready: false, missing:[],known:0 };
      if (countsAsPost(row.status)) day.posts++; else { day.pending++; day.cause = dayWaitCause([day.cause, fdcWaitCause(row.fail_reason)]); }
      if (countsAsPost(row.status)) {
        day.ready = true;
        for (const item of row.current_post_items ?? []) {
          const stored = Array.isArray(item.item_nutrition) ? item.item_nutrition[0] : item.item_nutrition;
          const normalized = stored ? requireStoredNutrition(stored as NutritionRow) : null;
          const calories = normalized?.calories;
          if(calories==null&&hasNutrientTrace(normalized?.micronutrients,1008)){const before=day.known??0;day.known=before+1;(day.trace??=[]).push(item.name);if(before===0||day.traceOnly)day.traceOnly=true;}
          else if(calories==null)(day.missing??=[]).push(item.name); else {day.kcal=(day.kcal??0)+Number(calories);day.known=(day.known??0)+1;delete day.traceOnly;}
        }
      }
      groups.set(date, day);
    }
    if ((data?.length ?? 0) < 100) break;
  }
  let posted: number | null = null;
  const summary = (): MonthSummary => ({ days: [...groups.values()].map(day => ({ ...day, cause: day.cause ?? null, missing:[...new Set(day.missing??[])], kcal: day.ready && !((day.known??0)===0&&day.missing?.length) ? day.kcal : null })).sort((a, b) => a.day.localeCompare(b.day)), posted: posted ?? groups.size });
  const intakeDates = new Set<string>();
  for (let offset = 0; ; offset += 1000) {
    const { data, error } = await supabase.from("intake_logs").select("logged_at,post_id")
      .eq("user_id", userId).is("post_id", null)
      .gte("logged_at", `${shiftDay(from, -1)}T00:00:00Z`).lt("logged_at", `${shiftDay(through, 2)}T00:00:00Z`)
      .order("logged_at", { ascending: true }).order("id", {ascending: true}).range(offset, offset + 999);
    if (error) throw new MonthIntakeError(month, summary());
    for (const row of data ?? []) {
      const date = dateInZone(row.logged_at, zone);
      if (date < from || date > through || groups.has(date)) continue;
      intakeDates.add(date);
    }
    if ((data?.length ?? 0) < 1000) break;
  }
  for (const date of intakeDates) groups.set(date, {day: date, kcal: null, posts: 0, pending: 0, cause: null, ready: false, missing: [], known: 0, intake: true});
  // Meds & vitamins marks and counts are separate from meal/drink days: a
  // day with only entries appears for its mark but does not change `posted`.
  posted = groups.size;
  const medCounts = await readMonthMedCounts(supabase, userId, zone, month);
  for (const [date, count] of medCounts) {
    const day = groups.get(date);
    if (day) day.meds = count;
    else groups.set(date, {day: date, kcal: null, posts: 0, pending: 0, cause: null, ready: false, missing: [], known: 0, meds: count});
  }
  return summary();
}

export async function getPostedMonthCounts(supabase: SupabaseClient, userId: string, zone: string): Promise<Record<string, number>> {
  const dates = new Set<string>();
  for (let offset = 0; ; offset += 1000) {
    const { data, error } = await supabase.from("posts").select("id,eaten_at").is("deleted_at", null).eq("user_id", userId).in("status", LOGGED_STATUSES)
      .order("eaten_at", { ascending: true }).order("id", { ascending: true }).range(offset, offset + 999);
    if (error) throw new Error("Posted months could not be loaded.");
    for (const post of data ?? []) dates.add(dateInZone(post.eaten_at, zone));
    if ((data?.length ?? 0) < 1000) break;
  }
  const months: Record<string, number> = {};
  for (const date of dates) months[date.slice(0, 7)] = (months[date.slice(0, 7)] ?? 0) + 1;
  return months;
}
