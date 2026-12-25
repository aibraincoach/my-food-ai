import {abortSignals} from '@/lib/cancellation';
import {optionalRead} from './optional-read';
import {readRefusedPhotos} from './refused-photos';
import {ownerLinkStatuses} from '@/lib/sharing/owner-status';
import {itemAppName,type AppName} from '@/lib/nutrition/app-name';
import {mextFoodNumber} from '../mext/record';
import { readPendingItems } from '@/lib/pipeline/pending-items';
import { getPostHydrationData, type DrinkCardData, type HydrationRecord } from "@/lib/intake/hydration";
import { dateInZone, getDayTotals, type FeedDayTotal } from "./days";
import { encodeFeedCursor, parseFeedCursor } from "./feed-cursor";
import type { SupabaseClient } from "@supabase/supabase-js";
import {viewerPhotoUrl} from '@/lib/posts/feed-photo-url';
import { getCurrentItems, getCurrentItemsForPosts, type Numeric, type CurrentItem } from "@/lib/nutrition/totals";
import {optionalMealEngagement,type MealEngagement} from '@/lib/social/engagement';
import {isGroupRepresentative,LINK_CHUNK,readMealGroupLinks,type MealGroupLink} from '@/lib/meal-groups/reads';

export type PostStatus =
  | "queued"
  | "processing"
  | "needs_input"
  | "ready"
  | "failed";

export interface FeedItem {
  source_ref?:string|null;
  not_eaten_grams?:number|null;
  not_eaten_calories?:number|null;
  not_eaten_count_text?:string|null;
  count_text?:string|null;
  supersedes?:string|null;
  gtin?: string | null;
  id: string;
  name: string;
  appName?: AppName | null;
  portion_text: string | null;
  portion_grams: Numeric;
  calories: Numeric;
  protein_g: Numeric;
  carbs_g: Numeric;
  fat_g: Numeric;
  fibre_g: Numeric;
  sugar_g: Numeric;
  sodium_mg: Numeric;
  micronutrients?: import("@/lib/nutrition/totals").StoredNutrient[];
}

export interface FeedPost extends Partial<MealEngagement> {
  shared_by_link?:boolean;
  share_code?:string;
  visibility?:import('@/lib/social/visibility').MealVisibility;
  itemsUnavailable?: boolean;
  /** #2019: the numbers a meal had before the work now running, or before it failed. Never counted as eaten. */
  previousItems?: FeedItem[];
  /** Not finished, but it had an answer before: its age says nothing about this wait. */
  answeredBefore?: true;
  /** #2019: photos of mine that others aren't shown. */
  refusedPhotos?: string[];
  revisionUnavailable?: boolean;
  mediaUnavailable?: boolean;
  expectedMediaIds?: string[];
  savedStateUnavailable?: boolean;
  hydrationUnavailable?: boolean;
  summariesDeferred?: boolean;
  fail_reason?: string | null;
  agentName?: string | null;
  agent_token_id?: string | null;
  saved_meal_id?:string|null;
  source_post_id?:string|null;
  gtin?: string | null;
  day?: string;
  modelCommentId?: string | null;
  analysisFingerprint?: string | null;
  kind?: "meal" | "drink";
  drinkSource?: "sheet" | "item";
  dayDrinks?: {glyph:import("@/lib/intake/drink-glyph").DrinkGlyph;ml:number}[];
  itemDrinks?: import("@/lib/intake/hydration").ItemDrinkRecord[];
  foodWaterMl?: number;
  dayHydration?: HydrationRecord;
  drink?: DrinkCardData | null;
  user_id?: string;
  handle?: string;
  avatar_media_id?: string | null;
  id: string;
  caption: string;
  eaten_at: string;
  status: PostStatus;
  needs_input?: unknown | null;
  question?: string | null;
  photoUrl: string | null;
  slides: {id?:string;url:string;kind?:"photo"|"card";not_eaten?:boolean;width?:number;height?:number}[];
  count_text?: string | null;
  created_at: string;
  items: FeedItem[];
  /** #1810: this card stands for a group of photos taken as one meal. */
  group?: {id:string;postIds:string[];eatenAtMin?:string;eatenAtMax?:string};
}

// Card rendering does not need an owner's discovery timestamp. Shared cards
// carry only their explicit projection and never enter the owner feed cache.
export type FeedCardPost = Omit<FeedPost,'created_at'> & {created_at?:string;sharedAvatarUrl?:string|null;example?:boolean;sharedNumbers?:import('@/lib/social/shared-numbers').SharedNumbers;pendingPhotos?:{width:number|null;height:number|null}[]};
export type CardNutritionItem = FeedItem & {source_ref?:unknown;resolution?:unknown;micronutrients:import('@/lib/nutrition/totals').StoredNutrient[]};
export function toFeedItems(items:readonly CardNutritionItem[]):FeedItem[]{
 return items.map(item=>({
  id:item.id,name:item.name,appName:itemAppName(item),gtin:item.gtin,portion_text:item.portion_text,portion_grams:item.portion_grams,
  not_eaten_grams:item.not_eaten_grams,not_eaten_calories:item.not_eaten_calories,not_eaten_count_text:item.not_eaten_count_text,
  count_text:item.count_text,supersedes:item.supersedes,calories:item.calories,protein_g:item.protein_g,carbs_g:item.carbs_g,
  fat_g:item.fat_g,fibre_g:item.fibre_g,sugar_g:item.sugar_g,sodium_mg:item.sodium_mg,
  ...(mextFoodNumber(item.source_ref)!==null?{source_ref:item.source_ref}:{}),
  micronutrients:item.micronutrients.filter(entry=>entry.nutrientId===1051||entry.marker!==undefined&&[1008,1003,1004,1005,1079,2000,1093].includes(entry.nutrientId??-1)),
 }));
}

// A ready meal ends with its numbers, drawn live; no stored picture stands for them (#1434).
// While a change is worked out, its owner sees the earlier numbers there (#2019).
const nutritionSlides = (status: string, earlier = 0): FeedPost['slides'] => status === 'ready' || status !== 'failed' && earlier > 0 ? [{url: '', kind: 'card'}] : [];

export function hasUnavailableFields(post: FeedCardPost): boolean {
  return Boolean(post.itemsUnavailable || post.revisionUnavailable || post.mediaUnavailable || post.savedStateUnavailable || post.hydrationUnavailable);
}
// A failed optional read is not a removal, an unsave or a zero. Preserve each
// previous field only when it still describes this owned post; nutrition also
// requires an identical analysis revision, and media respects known removals.
export function retainCompleteItems(previous: FeedPost | undefined, fresh: FeedPost): FeedPost {
  if (!previous || previous.id !== fresh.id) return fresh;
  const next = {...fresh};
  if (fresh.itemsUnavailable && previous.status === 'ready' && previous.items.length > 0
    && fresh.analysisFingerprint && fresh.analysisFingerprint === previous.analysisFingerprint) next.items = previous.items;
  if (fresh.savedStateUnavailable) next.saved_meal_id = previous.saved_meal_id;
  if (fresh.mediaUnavailable) {
    const expected = fresh.expectedMediaIds && new Set(fresh.expectedMediaIds);
    const photos = (slides: FeedPost['slides']) => slides.filter(slide => slide.kind !== 'card');
    const keep = photos(previous.slides).filter(slide => !expected || Boolean(slide.id && expected.has(slide.id)));
    const byId = new Map([...keep, ...photos(fresh.slides)].map(slide=>[slide.id ?? slide.url,slide]));
    next.slides = [...(expected ? fresh.expectedMediaIds!.flatMap(id=>byId.has(id)?[byId.get(id)!]:[]) : byId.values()), ...nutritionSlides(fresh.status, fresh.previousItems?.length)];
    next.photoUrl = next.slides.find(slide=>slide.kind==='photo')?.url ?? null;
  }
  if (fresh.hydrationUnavailable && previous.eaten_at === fresh.eaten_at && previous.day === fresh.day) {
    next.kind=previous.kind;next.drink=previous.drink;next.drinkSource=previous.drinkSource;
    next.dayDrinks=previous.dayDrinks;next.itemDrinks=previous.itemDrinks;next.foodWaterMl=previous.foodWaterMl;next.dayHydration=previous.dayHydration;
  }
  return next;
}

export const FEED_PAGE_SIZE = 20;

// Shared ID-only discovery query. Home records this window before reading its
// shorter page, so old off-page rows are not mistaken for newly posted meals.
export function readFeedDiscovery(db: SupabaseClient, userId: string) {
  return db.from("posts").select("id").is("deleted_at", null)
    .eq("user_id", userId).neq("status", "needs_input").or(VISIBLE_MEAL_FILTER)
    .order("created_at", {ascending:false}).order("id", {ascending:false})
    .limit(FEED_PAGE_SIZE).abortSignal(abortSignals.timeout(8000));
}

const UNSETTLED: PostStatus[] = ["queued", "processing", "needs_input"];

export function isSettled(status: PostStatus): boolean {
  return !UNSETTLED.includes(status);
}

// post_media stores the original shot; the feed copy shares the path
// with ".feed" inserted before the extension (item 5).
function feedPathFor(storagePath: string): string {
  const dot = storagePath.lastIndexOf(".");
  const base = dot < 0 ? storagePath : storagePath.slice(0, dot);
  return `${base}.feed.jpg`;
}

function requiredPhotoUrl(owner:string,post:string,media:string,secret:string|null|undefined,visibility:string|undefined,viewer?:string):string {
 const url=viewerPhotoUrl({owner,viewer,post,media,audience:visibility,secret});
 if(!url)throw new Error('The photo identity is unavailable.');
 return url;
}

const answeredBefore=(row:PostRow)=>row.status!=='ready'&&row.analysis_initialized_at?{answeredBefore:true as const}:{};
export interface PostRow {
  analysis_initialized_at?: string | null;
  share_code?:string;
  visibility?:import('@/lib/social/visibility').MealVisibility;
  fail_reason?: string | null;
  agent_token_id?: string | null;
  agent_tokens?: { name: string } | { name: string }[] | null;
  user_id: string;
  created_at: string;
  id: string;
  caption: string;
  eaten_at: string;
  status: PostStatus;
}


export async function latestRevision(client:SupabaseClient,postId:string):Promise<{modelCommentId:string|null;fingerprint:string}|null> {
 const {data,error}=await client.rpc('feedback_revision',{p_post_id:postId}).abortSignal(abortSignals.timeout(8000));
 if(error)throw new Error('Analysis revision could not be read.');
 return data;
}

async function profileForOwner(supabase: SupabaseClient, userId: string) {
  const {data}=await supabase.from('profiles').select('handle,avatar_media_id').eq('id',userId).maybeSingle();
  return {handle:String(data?.handle??''),avatar_media_id:data?.avatar_media_id??null};
}

export async function toFeedPost(
  supabase: SupabaseClient,
  row: PostRow,
  zone?: string,
  known?: {items: FeedItem[]; revisionBefore: Awaited<ReturnType<typeof latestRevision>>; media?: {id:string;storage_path:string;kind:string;not_eaten:boolean;width?:number|null;height?:number|null}[]; profile?: {handle:string;avatar_media_id:string|null}},
  viewerId?: string
): Promise<FeedPost> {
  const revisionBefore=known?known.revisionBefore:row.status==="ready"?await latestRevision(supabase,row.id):null;
  const profile=known?.profile??await profileForOwner(supabase,row.user_id);
  const { data: media, error: mediaError } = known?.media ? {data:known.media,error:null} : await supabase.from("post_media")
    .select("id,storage_path,kind,not_eaten,width,height,photo_secret").eq("post_id",row.id).eq("kind","photo").order("position");
  if(mediaError) throw new Error(mediaError.message);
  const slides = (await Promise.all((media ?? []).map(async (entry) => {
    try { return {id:entry.id,url: requiredPhotoUrl(row.user_id,row.id,entry.id,(entry as {photo_secret?:string|null}).photo_secret,row.visibility,viewerId),kind:"photo" as const,not_eaten:Boolean(entry.not_eaten),width:entry.width??undefined,height:entry.height??undefined}; }
    catch { return null; }
  }))).filter((entry): entry is NonNullable<typeof entry> => entry !== null);
  const photoUrl = slides.find(slide=>slide.kind==='photo')?.url ?? null;
  const [linkStatus, engagement, refused] = await Promise.all([
    optionalRead('link-status',()=>ownerLinkStatuses(supabase,viewerId,[row]),new Map<string,boolean>()),
    optionalMealEngagement(supabase,[row.id]),
    readRefusedPhotos(supabase,viewerId,[row.id]),
  ]);

  const items: FeedItem[] = row.status === "ready" ? known?.items ?? await getCurrentItems(supabase, row.id) : [];
  const previousItems = row.status === "ready" ? [] : known?.items ?? toFeedItems(await optionalRead('previous-items', () => getCurrentItems(supabase, row.id), []));

  const {data:saved,error:savedError}=await supabase.from('saved_meals').select('id').eq('source_post_id',row.id).maybeSingle();
  if(savedError)throw new Error('Saved meal state could not be read.');
  const revisionAfter=row.status==="ready"?await latestRevision(supabase,row.id):null;
  return {
    ...engagement.get(row.id),
    shared_by_link:linkStatus.get(row.id)??false,
    mediaUnavailable: slides.length !== (media?.length??0),expectedMediaIds:media?.map(entry=>entry.id),
    revisionUnavailable: row.status === "ready" && JSON.stringify(revisionBefore) !== JSON.stringify(revisionAfter),
    fail_reason: row.fail_reason ?? null,
    agentName: (Array.isArray(row.agent_tokens) ? row.agent_tokens[0] : row.agent_tokens)?.name ?? null,
    agent_token_id: row.agent_token_id ?? null,
    saved_meal_id:saved?.id??null,
    modelCommentId: row.status==="ready"&&JSON.stringify(revisionBefore)===JSON.stringify(revisionAfter)?revisionAfter?.modelCommentId??null:null,
    analysisFingerprint:row.status==="ready"&&JSON.stringify(revisionBefore)===JSON.stringify(revisionAfter)?revisionAfter?.fingerprint??null:null,
    day: zone ? dateInZone(row.eaten_at, zone) : undefined,
    gtin: items.find(item=>item.gtin)?.gtin,
    user_id: row.user_id,
    handle: profile.handle,
    avatar_media_id: profile.avatar_media_id,
    id: row.id,
    ...(row.visibility?{visibility:row.visibility}:{}),
    ...(row.visibility==='everyone'&&row.user_id===viewerId&&row.share_code?{share_code:row.share_code}:{}),caption: row.caption,
    eaten_at: row.eaten_at,
    status: row.status,
    photoUrl,
    slides: [...slides, ...nutritionSlides(row.status, previousItems.length)],
    created_at: row.created_at,
    items,
    ...(previousItems.length?{previousItems}:{}),...answeredBefore(row),...(refused.has(row.id)?{refusedPhotos:refused.get(row.id)}:{}),
    count_text: (items[0] as FeedItem & {count_text?:string|null})?.count_text??null,
  };
}

// Batch optional card fields by page; a failed auxiliary read never strands Home.

export async function toFeedPosts(db: SupabaseClient, rows: PostRow[], zone = "UTC", viewerId?: string): Promise<FeedPost[]> {
  if (!rows.length) return [];
  const linkRead=optionalRead('link-status',()=>ownerLinkStatuses(db,viewerId,rows),new Map<string,boolean>());
  const ids = rows.map(row => row.id), ready = rows.filter(row => row.status === 'ready');
  const revisions = () => optionalRead('revision', async () => {
  if (!ready.length) return ready.map(() => null);
  const {data, error} = await db.rpc('feedback_revisions', {p_post_ids: ready.map(row => row.id)}).abortSignal(abortSignals.timeout(8000));
  if (error) throw new Error('Analysis revisions could not be read.');
  const byId = new Map((data as {post_id: string; revision: {modelCommentId: string|null; fingerprint: string}|null}[]).map(entry => [entry.post_id, entry.revision]));
  return ready.map(row => byId.get(row.id) ?? null);
}, null as ({modelCommentId: string|null; fingerprint: string}|null)[]|null);
  // Start immutable media and its signed URLs immediately. SSR can emit the
  // first-photo preload while the revision-fenced nutrition is still reading.
  const mediaRead = optionalRead<null | {id:string;post_id:string;storage_path:string;kind:string;not_eaten:boolean;position:number;width:number|null;height:number|null}[]>('media', async () => {
    const result = await db.from('post_media').select('id,post_id,storage_path,kind,not_eaten,position,width,height,photo_secret').in('post_id', ids).eq('kind','photo').order('position').abortSignal(abortSignals.timeout(8000));
    if (result.error) throw result.error; return result.data ?? [];
  }, null);
  const savedRead = optionalRead<null | {id:string;source_post_id:string}[]>('saved', async () => {
    const result = await db.from('saved_meals').select('id,source_post_id').in('source_post_id', ids).abortSignal(abortSignals.timeout(8000));
    if (result.error) throw result.error; return result.data ?? [];
  }, null);
  const urlRead = mediaRead.then(async media => {
    const owners=new Map(rows.map(row=>[row.id,row.user_id])),audiences=new Map(rows.map(row=>[row.id,row.visibility]));
    const smallPhotos=new Map<string,string>();
    for(const entry of media??[]){
      const owner=owners.get(entry.post_id);
      const url=entry.kind==='photo'&&owner?viewerPhotoUrl({owner,viewer:viewerId,post:entry.post_id,media:entry.id,audience:audiences.get(entry.post_id),secret:(entry as {photo_secret?:string|null}).photo_secret}):null;
      if(url)smallPhotos.set(feedPathFor(entry.storage_path),url);
    }
    const urls=new Map(smallPhotos);
    return urls;
  });
  const profileRead = optionalRead('profiles', async () => {
    const userIds = [...new Set(rows.map(row => row.user_id))];
    const {data, error} = await db.from('profiles').select('id,handle,avatar_media_id').in('id', userIds).abortSignal(abortSignals.timeout(8000));
    if (error) throw error;
    return new Map((data ?? []).map(entry => [entry.id, {handle: String(entry.handle ?? ''), avatar_media_id: entry.avatar_media_id ?? null}]));
  }, new Map<string, {handle: string; avatar_media_id: string | null}>());
  const beforeRead = revisions();
  const waiting = rows.filter(row => row.status !== 'ready').map(row => row.id);
  const previousRead = waiting.length ? optionalRead('previous-items', () => getCurrentItemsForPosts(db, waiting), new Map<string, CurrentItem[]>()) : Promise.resolve(new Map<string, CurrentItem[]>());
  const nutritionRead = beforeRead.then(() => optionalRead('items', () => getCurrentItemsForPosts(db, ready.map(row => row.id)), new Map<string, CurrentItem[]>()));
  const afterRead = nutritionRead.then(() => revisions());
  const [media, nutrition, saved, urls, profiles, before, after, linkStatus, engagement, previous, refused] = await Promise.all([mediaRead, nutritionRead, savedRead, urlRead, profileRead, beforeRead, afterRead, linkRead, optionalMealEngagement(db,ids), previousRead, readRefusedPhotos(db,viewerId,ids)]);
  const unstable = new Set(ready.filter((_,index) => before === null || after === null || JSON.stringify(before[index]) !== JSON.stringify(after[index])).map(row=>row.id));
  const revisionById = new Map(ready.map((row,index) => [row.id, !unstable.has(row.id) ? after?.[index] : null]));
  return rows.map(row => {
    const items=toFeedItems(nutrition.get(row.id)??[]);
    const ownMedia = media?.filter(entry => entry.post_id === row.id);
    const slides = (ownMedia ?? []).flatMap(entry => {
      const url = urls.get(feedPathFor(entry.storage_path));
      return url!==undefined ? [{ id: entry.id, url, kind: 'photo' as const, not_eaten: Boolean(entry.not_eaten), width: entry.width ?? undefined, height: entry.height ?? undefined }] : [];
    });
    const revision = revisionById.get(row.id);
    const profile = profiles.get(row.user_id) ?? {handle: '', avatar_media_id: null};
    return { ...engagement.get(row.id), shared_by_link:linkStatus.get(row.id)??false, revisionUnavailable: unstable.has(row.id), mediaUnavailable: media === null || slides.length !== (ownMedia?.length ?? 0), expectedMediaIds: ownMedia?.map(entry=>entry.id), savedStateUnavailable: saved === null, itemsUnavailable: row.status === 'ready' && !nutrition.has(row.id), fail_reason: row.fail_reason ?? null, agentName: (Array.isArray(row.agent_tokens) ? row.agent_tokens[0] : row.agent_tokens)?.name ?? null,
      agent_token_id: row.agent_token_id ?? null, saved_meal_id: saved?.find(entry => entry.source_post_id === row.id)?.id ?? null,
      modelCommentId: revision?.modelCommentId ?? null, analysisFingerprint: revision?.fingerprint ?? null,
      day: dateInZone(row.eaten_at, zone), gtin: items.find(item => item.gtin)?.gtin,
      user_id: row.user_id, handle: profile.handle, avatar_media_id: profile.avatar_media_id,
      id: row.id, ...(row.visibility?{visibility:row.visibility}:{}),
    ...(row.visibility==='everyone'&&row.user_id===viewerId&&row.share_code?{share_code:row.share_code}:{}),caption: row.caption, eaten_at: row.eaten_at, status: row.status, created_at: row.created_at,
      photoUrl: slides.find(slide=>slide.kind==='photo')?.url ?? null, slides: [...slides, ...nutritionSlides(row.status, previous.get(row.id)?.length)], items, count_text: items[0]?.count_text ?? null,
      ...(previous.get(row.id)?.length?{previousItems:toFeedItems(previous.get(row.id)!)}:{}),...answeredBefore(row),...(refused.has(row.id)?{refusedPhotos:refused.get(row.id)}:{}) };
  });
}

// Microsecond-exact instant (Postgres timestamps keep microseconds; Date.parse truncates to ms).
export function eatenMicros(value: string): bigint {
  const match = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d{1,6}))?(Z|[+-]\d{2}:\d{2})$/.exec(value);
  if (!match) return BigInt(Date.parse(value)) * BigInt(1000);
  const base = Date.parse(match[1] + 'Z');
  const offset = match[3] === 'Z' ? 0 : (match[3].startsWith('-') ? -1 : 1) * (Number(match[3].slice(1, 3)) * 60 + Number(match[3].slice(4, 6))) * 60000;
  return BigInt(base - offset) * BigInt(1000) + BigInt((match[2] ?? '').padEnd(6, '0'));
}

export const VISIBLE_MEAL_FILTER="needs_input.is.null,status.eq.failed";

// Stable keyset pagination by eaten_at (when the meal was eaten): the ID breaks ties between equal timestamps.
export const FEED_POST_COLUMNS="id,user_id,caption,eaten_at,visibility,share_code,status,created_at,fail_reason,analysis_initialized_at,agent_token_id,agent_tokens(name)";

// One group card: the first photo's post with every photo's foods and slides.
export function mergeGroupedCard(card: FeedPost, link: MealGroupLink | undefined, byId: Map<string, FeedPost>): FeedPost {
  if (!link || link.postIds.length < 2) return card;
  const members = link.postIds.map(id => byId.get(id)).filter((member): member is FeedPost => Boolean(member));
  if (members.length < 2) return card;
  const times = members.map(member => member.eaten_at).sort((a, b) => a.localeCompare(b));
  return {
    ...card,
    caption: members.find(member => member.caption?.trim())?.caption ?? "",
    items: members.flatMap(member => member.items),
    // One part's old numbers aren't the group's.
    previousItems: undefined,
    refusedPhotos: members.flatMap(member => member.refusedPhotos ?? []),
    slides: members.flatMap(member => member.slides),
    photoUrl: card.photoUrl ?? members.find(member => member.photoUrl)?.photoUrl ?? null,
    group: { id: link.groupId, postIds: link.postIds, eatenAtMin: times[0], eatenAtMax: times[times.length - 1] },
  };
}

export async function getFeed(
  supabase: SupabaseClient,
  userId: string,
  before: string | null = null,
  zone = "UTC",
  limit = FEED_PAGE_SIZE,
  options: { summaries?: boolean; knownDays?: readonly string[] } = {}
): Promise<{posts: FeedPost[]; nextCursor:string|null; days: FeedDayTotal[]; discoveryIds?: string[]}> {
  const cursor = before === null ? null : parseFeedCursor(before);
  limit = Math.max(1, Math.min(FEED_PAGE_SIZE, Math.trunc(limit) || FEED_PAGE_SIZE));
  // Await the ID window first: a transaction committing afterwards must remain
  // discoverable even when it supplies an older eaten_at or created_at.
  const discoveryIds = before === null && limit < FEED_PAGE_SIZE ? await optionalRead('discovery', async () => {
    const {data,error}=await readFeedDiscovery(supabase,userId);
    if(error)throw error;
    return (data??[]).map(row=>row.id as string);
  }, undefined as string[]|undefined) : undefined;
  const readBatch = async (rawCursor: {eaten_at:string;id:string}|null) => {
    let query = supabase
      .from("posts")
      .select(FEED_POST_COLUMNS).is("deleted_at", null)
      .eq("user_id", userId).neq("status","needs_input")
      .order("eaten_at", { ascending: false })
      .order("id", { ascending: false })
      .limit(limit + 1);
    query = rawCursor ? query.or(`and(or(${VISIBLE_MEAL_FILTER}),or(eaten_at.lt.${rawCursor.eaten_at},and(eaten_at.eq.${rawCursor.eaten_at},id.lt.${rawCursor.id})))`) : query.or(VISIBLE_MEAL_FILTER);
    return query.abortSignal(abortSignals.timeout(8000));
  };
  // A group shows once as its first photo's post; other photos in the page are
  // skipped, so keep reading raw batches until enough group cards are found.
  const repRows: PostRow[] = [];
  const links = new Map<string, MealGroupLink>();
  const rawRows = new Map<string, PostRow>();
  const emittedGroups = new Set<string>();
  // Visible members of a group whose first photo has not appeared in a scanned
  // batch; kept so a group whose representative is filtered (e.g. needs_input)
  // still shows once with its visible photos instead of disappearing.
  const pendingGroups = new Map<string, {row: PostRow; link: MealGroupLink; position: number}>();
  let rawCursor = cursor;
  let passes = 0;
  let exhausted = false;
  const postStarted = Date.now();
  while (repRows.length <= limit && passes++ < 20) {
    const {data,error,status} = await readBatch(rawCursor);
    if (typeof window === 'undefined') console.info(`feed read posts ${Date.now() - postStarted} status ${status}`);
    if (error) throw new Error(error.message);
    const batch = (data ?? []) as PostRow[];
    if (!batch.length) { exhausted = true; break; }
    for (const row of batch) rawRows.set(row.id, row);
    const batchLinks = await readMealGroupLinks(supabase, batch.map(row => row.id));
    for (const [postId, link] of batchLinks) links.set(postId, link);
    for (const row of batch) {
      const link = links.get(row.id);
      if (!link) { repRows.push(row); continue; }
      if (isGroupRepresentative(row.id, links)) {
        if (!emittedGroups.has(link.groupId)) { emittedGroups.add(link.groupId); repRows.push(row); }
        continue;
      }
      const position = link.postIds.indexOf(row.id);
      const seen = pendingGroups.get(link.groupId);
      if (!seen || position < seen.position) pendingGroups.set(link.groupId, {row, link, position});
    }
    if (batch.length < limit + 1) { exhausted = true; break; }
    rawCursor = parseFeedCursor(encodeFeedCursor(batch.at(-1)!));
  }
  const candidates = [...pendingGroups.entries()].filter(([groupId]) => !emittedGroups.has(groupId));
  if (candidates.length) {
    // A visible representative will be read in this or a later batch; only a group
    // whose first visible member is on this page is promoted, so a group straddling
    // a page boundary is shown once, on the page that holds its earliest visible photo.
    const candidateIds = [...new Set(candidates.flatMap(([, entry]) => entry.link.postIds))];
    const visible = new Set<string>();
    for (let start = 0; start < candidateIds.length; start += 80) {
      const chunk = candidateIds.slice(start, start + 80);
      const { data, error } = await supabase.from("posts").select("id").in("id", chunk).eq("user_id", userId)
        .is("deleted_at", null).neq("status", "needs_input").or(VISIBLE_MEAL_FILTER).abortSignal(abortSignals.timeout(8000));
      if (error) throw new Error(error.message);
      for (const row of (data ?? []) as {id:string}[]) visible.add(row.id);
    }
    for (const [groupId, entry] of candidates) {
      const earliestVisible = entry.link.postIds.find(id => visible.has(id));
      if (!earliestVisible || earliestVisible !== entry.row.id) continue;
      emittedGroups.add(groupId);
      repRows.push(entry.row);
    }
    repRows.sort((a, b) => {
      const left = eatenMicros(b.eaten_at), right = eatenMicros(a.eaten_at);
      return left === right ? b.id.localeCompare(a.id) : left > right ? 1 : -1;
    });
  }
  const page = repRows.slice(0, limit);
  const memberIds = [...new Set(page.flatMap(row => links.get(row.id)?.postIds ?? []))].filter(id => !rawRows.has(id));
  for (let start = 0; start < memberIds.length; start += LINK_CHUNK) {
    const chunk = memberIds.slice(start, start + LINK_CHUNK);
    const { data, error } = await supabase.from("posts").select(FEED_POST_COLUMNS).is("deleted_at", null)
      .in("id", chunk).or(VISIBLE_MEAL_FILTER).abortSignal(abortSignals.timeout(8000));
    if (error) throw new Error(error.message);
    for (const row of (data ?? []) as PostRow[]) rawRows.set(row.id, row);
  }
  const pageIds = new Set(page.map(row => row.id));
  const groupMemberIds = new Set(page.flatMap(row => links.get(row.id)?.postIds ?? []));
  const cardRows = [...rawRows.values()].filter(row => pageIds.has(row.id) || groupMemberIds.has(row.id));
  const cards = await toFeedPosts(supabase, cardRows, zone, userId);
  const cardById = new Map(cards.map(card => [card.id, card]));
  const posts = page.flatMap(row => { const card = cardById.get(row.id); return card ? [mergeGroupedCard(card, links.get(row.id), cardById)] : []; });
  const knownDays = new Set(options.knownDays ?? []);
  const missingDays = [...new Set(page.map(row => dateInZone(row.eaten_at, zone)))].filter(day => !knownDays.has(day));
  const [hydration, days] = options.summaries === false ? [{}, []] as [Record<string, import('@/lib/intake/hydration').PostHydrationData>, FeedDayTotal[]] : await Promise.all([
    optionalRead('hydration', () => getPostHydrationData(supabase, userId, posts.map(post => ({...post,items:post.items.map(item=>({...item,micronutrients:item.micronutrients??[]}))})), zone), {}),
    missingDays.length ? optionalRead('day-totals', () => getDayTotals(supabase,userId,zone,missingDays), []) : Promise.resolve([]),
  ]);
  // When the pass cap stops a page early with more raw rows behind it, continue from the
  // last raw row scanned; only a genuinely finished feed returns no cursor.
  const nextCursor = repRows.length>limit ? encodeFeedCursor(page.at(-1)!) : (!exhausted && rawCursor ? encodeFeedCursor(rawCursor) : null);
  return {discoveryIds,posts:posts.map(post => ({ ...post, ...hydration[post.id], hydrationUnavailable: options.summaries !== false && !hydration[post.id], summariesDeferred: options.summaries === false })), days, nextCursor};
}

type CardWaiter = {resolve: (card: FeedPost | null) => void; reject: (error: unknown) => void};
const browserCardBatches = new WeakMap<SupabaseClient, Map<string, Map<string, CardWaiter[]>>>();
function queueBrowserCard(db: SupabaseClient, postId: string, zone: string): Promise<FeedPost | null> {
  return new Promise((resolve, reject) => {
    let zones = browserCardBatches.get(db);
    if (!zones) { zones = new Map(); browserCardBatches.set(db, zones); }
    let waiting = zones.get(zone);
    if (!waiting) {
      waiting = new Map(); zones.set(zone, waiting);
      const group = waiting, ownerZones = zones;
      setTimeout(() => {
        ownerZones.delete(zone);
        const params = new URLSearchParams({ids: [...group.keys()].join(','), tz: zone});
        void fetch(`/api/feed?${params}`, {cache:'no-store',signal:abortSignals.timeout(15000)}).then(async response=>{
          if(!response.ok)throw new Error('Meal details could not be loaded.');
          return (await response.json() as {posts:FeedPost[]}).posts;
        }).then(cards => {
          const byId = new Map(cards.map(card => [card.id, card]));
          for (const [id, waiters] of group) for (const waiter of waiters) waiter.resolve(byId.get(id) ?? null);
        }).catch(error => { for (const waiters of group.values()) for (const waiter of waiters) waiter.reject(error); });
      }, 0);
    }
    waiting.set(postId, [...(waiting.get(postId) ?? []), {resolve, reject}]);
  });
}

// One card's worth of data, used for realtime refreshes and polling.
export async function getPostCard(
  supabase: SupabaseClient,
  postId: string,
  // Realtime refreshes run in the browser and must retain its local-day record.
  // Server entry points pass the request's explicit/cookie zone.
  zone = Intl.DateTimeFormat().resolvedOptions().timeZone
): Promise<FeedPost | null> {
  if (typeof window !== 'undefined') return queueBrowserCard(supabase, postId, zone);
  const { data, error } = await supabase
    .from("posts")
    .select("id,user_id,caption,eaten_at,visibility,share_code,status,created_at,fail_reason,agent_token_id,agent_tokens(name)").is("deleted_at", null)
    .eq("id", postId).or(VISIBLE_MEAL_FILTER)
    .maybeSingle<PostRow>();
  if (error) {
    throw new Error(error.message);
  }
  if (!data) return null;
  const post = await toFeedPost(supabase, data, zone, undefined);
  const hydration = await optionalRead('hydration', () => getPostHydrationData(supabase, data.user_id, [{...post,items:post.items.map(item=>({...item,micronutrients:item.micronutrients??[]}))}], zone), {});
  return { ...post, ...hydration[post.id] };
}

// Search preserves the RPC's relevance order while sharing hydration reads for
// every result on a page, just like the Home feed.
export async function getPostCards(supabase: SupabaseClient, postIds: string[], zone = "UTC", viewerId?: string): Promise<FeedPost[]> {
  if (!postIds.length) return [];
  const { data, error } = await supabase.from("posts").select(FEED_POST_COLUMNS).is("deleted_at", null)
    .in("id", postIds).or(VISIBLE_MEAL_FILTER).abortSignal(abortSignals.timeout(8000));
  if (error) throw new Error("Meals could not be loaded.");
  const rows = (data ?? []) as PostRow[];
  // A group appears once as its first photo's post; a match on any photo finds it.
  const links = await readMealGroupLinks(supabase, rows.map(row => row.id));
  const rowsById = new Map(rows.map(row => [row.id, row]));
  const representativeInRows = (id: string) => {
    const link = links.get(id);
    if (!link) return rowsById.has(id) ? id : null;
    return link.postIds.find(postId => rowsById.has(postId)) ?? null;
  };
  const needed = [...new Set(postIds.flatMap(id => {
    const link = links.get(id);
    const seeds = link ? link.postIds : [id];
    return seeds.filter(postId => !rowsById.has(postId));
  }))];
  for (let start = 0; start < needed.length; start += LINK_CHUNK) {
    const chunk = needed.slice(start, start + LINK_CHUNK);
    const extra = await supabase.from("posts").select(FEED_POST_COLUMNS).is("deleted_at", null)
      .in("id", chunk).or(VISIBLE_MEAL_FILTER).abortSignal(abortSignals.timeout(8000));
    if (extra.error) throw new Error("Meals could not be loaded.");
    for (const row of (extra.data ?? []) as PostRow[]) rowsById.set(row.id, row);
  }
  const wantedIds: string[] = [];
  for (const id of postIds) {
    const representative = representativeInRows(id) ?? (links.has(id) ? representativeInRows(links.get(id)!.postIds[0]) : null) ?? (rowsById.has(id) ? id : null);
    if (representative && !wantedIds.includes(representative)) wantedIds.push(representative);
  }
  const allRows = [...rowsById.values()].filter(row => wantedIds.includes(row.id) || [...links.values()].some(link => wantedIds.includes(representativeInRows(link.postIds[0]) ?? link.postIds[0]) && link.postIds.includes(row.id)));
  const cards = await toFeedPosts(supabase, allRows, zone, viewerId);
  const cardById = new Map(cards.map(card => [card.id, card]));
  const merged = wantedIds.flatMap(id => { const card = cardById.get(id); return card ? [mergeGroupedCard(card, links.get(id), cardById)] : []; });
  const hydrated = new Map<string, FeedPost>();
  for (const userId of new Set(allRows.map(row => row.user_id))) {
    const ids = new Set(allRows.filter(row => row.user_id === userId).map(row => row.id));
    const owned = merged.filter(post => ids.has(post.id));
    const values = await optionalRead('hydration', () => getPostHydrationData(supabase, userId, owned.map(post => ({ ...post, items: post.items.map(item => ({ ...item, micronutrients: item.micronutrients ?? [] })) })), zone), {});
    for (const post of owned) hydrated.set(post.id, { ...post, ...values[post.id], hydrationUnavailable: !values[post.id] });
  }
  return wantedIds.flatMap(id => { const post = hydrated.get(id); return post ? [post] : []; });
}

// Progress names and the failure reason are read separately so the card read stays small.
export async function getPendingItems(db: SupabaseClient, id: string): Promise<{ pendingItems: ReturnType<typeof readPendingItems>; fail_reason: string | null }> {
  const { data, error } = await db.from('posts').select('pending_items,fail_reason').eq('id', id).abortSignal(abortSignals.timeout(8000)).maybeSingle();
  if (error) throw error;
  return { pendingItems: readPendingItems(data?.pending_items), fail_reason: (data?.fail_reason as string | null) ?? null };
}
