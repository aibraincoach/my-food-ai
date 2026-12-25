import {mediaReadsUseR2} from '@/lib/media/store/read-mode';
import {sessionMediaStore} from '@/lib/media/store/supabase';
import type {MediaObjects} from '@/lib/media/store/types';
import {mextFoodNumber} from '../mext/record';
import {parseCommentMessage} from './comment-message';
import {cardTranslator} from '@/i18n/card';
import {nutritionTranslator} from '@/i18n/nutrition';
import {CaptureFailureError} from '@/lib/posts/capture-failure';
import { getPostHydrationData } from "@/lib/intake/hydration";
import { cardDataFromRow } from "@/lib/pipeline/card-data";
import { getFoodById, searchFoods } from "@/lib/fdc/client";
import { isUnit, OZ_G, roundGrams, toGrams, type Unit } from "@/lib/nutrition/units";
import { scaleNutrition } from "@/lib/fdc/nutrients";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getCurrentItems, getCurrentItemsForPosts, type CurrentItem } from "@/lib/nutrition/totals";
import { readMealGroupLinks, readVisibleMealGroupLink } from "@/lib/meal-groups/reads";
import { FEED_POST_COLUMNS, latestRevision, mergeGroupedCard, toFeedPost, toFeedPosts, type PostRow as FeedRow, type FeedPost } from "@/lib/posts/feed";
import { viewerPhotoUrl } from "@/lib/posts/feed-photo-url";

export type ItemBox = { left: number; top: number; right: number; bottom: number };
export type DetailItem = Omit<CurrentItem, "box"> & { box: ItemBox | null; maskUrl: string | null; postId?: string };
export type DetailPhoto = { id?:string; postId?:string; url: string; previewUrl?: string; width: number; height: number; not_eaten?:boolean; expiresAt?: number };
export type DetailSlide = FeedPost["slides"][number] & {previewUrl?:string;width?:number;height?:number;postId?:string};
export type ItemEdit = { action: "rename" | "portion" | "remove" | "add"; item_id?: string; name?: string; portion_grams?: number; portion_amount?: number; portion_unit?: Unit; box?: ItemBox; fdc_selection?: { id: number; query: string } };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (value: unknown): value is string => typeof value === "string" && UUID.test(value);

export function itemBox(raw: unknown): ItemBox | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const b = raw as Record<string, unknown>;
  if (![b.left, b.top, b.right, b.bottom].every((n) => typeof n === "number" && Number.isFinite(n))) return null;
  const box = b as ItemBox;
  return box.left >= 0 && box.top >= 0 && box.right > box.left && box.bottom > box.top ? box : null;
}

export function parseItemEdit(body: unknown): ItemEdit {
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new CaptureFailureError({code:"route_2ca2e00fb810"});
  let b = body as Record<string, unknown>;
  // An amount in another unit: oz converts exactly here; cup and piece need the food's stated weight, so the grams
  // stay a placeholder until editPostItem resolves them against the matched FDC food.
  let unit: Unit | undefined;
  if (b.portion_unit !== undefined) {
    if (!isUnit(b.portion_unit) || b.portion_grams !== undefined) throw new CaptureFailureError({code:"route_c5bd1647f9bd"});
    const amount = b.portion_amount;
    if (typeof amount !== "number" || !Number.isFinite(amount) || amount <= 0 || amount > 100000) throw new CaptureFailureError({code:"route_9cd1c6a5e605"});
    unit = b.portion_unit;
    b = { ...b, portion_grams: unit === "g" ? amount : unit === "oz" ? roundGrams(amount * OZ_G) : 1 };
  }
  if (!["rename", "portion", "remove", "add"].includes(String(b.action))) throw new CaptureFailureError({code:"route_03e925ee5ab3"});
  const action = b.action as ItemEdit["action"];
  if (action !== "add" && !isUuid(b.item_id)) throw new CaptureFailureError({code:"route_5561bc342413"});
  if (action === "add" && b.item_id !== undefined) throw new CaptureFailureError({code:"route_05c0f4dd04ce"});
  if (b.name !== undefined && (typeof b.name !== "string" || !b.name.trim() || b.name.trim().length > 160)) throw new CaptureFailureError({code:"route_81d10ffbaaa2"});
  if ((action === "add" || action === "rename") && b.name === undefined) throw new CaptureFailureError({code:"route_54d33a418d04"});
  if (b.portion_grams !== undefined && (typeof b.portion_grams !== "number" || !Number.isFinite(b.portion_grams) || b.portion_grams <= 0 || b.portion_grams > 100000)) throw new CaptureFailureError({code:"route_ccf0d08bc2bc"});
  if ((action === "add" || action === "portion") && b.portion_grams === undefined) throw new CaptureFailureError({code:"route_9930567fd4af"});
  let selection: ItemEdit["fdc_selection"];
  if (b.fdc_selection !== undefined) {
    const selected = b.fdc_selection as Record<string, unknown> | null;
    if (!selected || typeof selected !== "object" || !Number.isSafeInteger(selected.id) || Number(selected.id) <= 0
      || typeof selected.query !== "string" || selected.query.trim().length < 2 || selected.query.trim().length > 160
      || action === "remove" || b.name === undefined || b.portion_grams === undefined) throw new CaptureFailureError({code:"route_f1e6d13a4044"});
    selection = { id: selected.id as number, query: selected.query.trim() };
  }
  const box = b.box === undefined ? undefined : itemBox(b.box);
  if (box === null || (b.box !== undefined && action !== "add")) throw new CaptureFailureError({code:"route_59efe5e321a6"});
  return { action, item_id: b.item_id as string | undefined, name: typeof b.name === "string" ? b.name.trim() : undefined,
    portion_grams: b.portion_grams as number | undefined, box, fdc_selection: selection,
    ...(unit ? { portion_amount: b.portion_amount as number, portion_unit: unit } : {}) };
}

const UNIT_UNAVAILABLE = { code: "UNIT", message: "No weight is known for that unit." };


export async function editPostItem(admin: SupabaseClient, postId: string, userId: string, edit: ItemEdit) {
  let before: string | null = null;
  let beforeGrams:number|null=null;
  if (edit.item_id) {
    const { data } = await admin.from("current_post_items").select("name,portion_grams").eq("id", edit.item_id).eq("post_id", postId).maybeSingle();
    before = (data as { name?: string } | null)?.name ?? null;
    beforeGrams=data?.portion_grams==null?null:Number(data.portion_grams);
  }
  if (edit.portion_unit === "cup" || edit.portion_unit === "piece") {
    let foodId = edit.fdc_selection?.id ?? null;
    if (foodId === null && edit.item_id) {
      const { data } = await admin.from("item_nutrition").select("source_ref").eq("post_item_id", edit.item_id).maybeSingle();
      const sourceRef=(data as {source_ref?:string|null}|null)?.source_ref;
      // The MEXT table provides no cup/piece measures. Do not reinterpret its
      // five-digit identity as a USDA id or invent a grams conversion.
      if(mextFoodNumber(sourceRef)!==null)return {error:UNIT_UNAVAILABLE,itemId:null};
      const ref = Number(sourceRef);
      foodId = Number.isSafeInteger(ref) && ref > 0 ? ref : null;
    }
    const grams = foodId === null ? null : toGrams(edit.portion_amount!, edit.portion_unit, (await getFoodById(admin, foodId)).portions ?? []);
    if (grams === null) return { error: UNIT_UNAVAILABLE, itemId: null };
    edit = { ...edit, portion_grams: roundGrams(grams) };
  }
  let nutrition;
  if (edit.fdc_selection) {
    const food = (await searchFoods(admin, edit.fdc_selection.query)).find((row) => row.fdcId === edit.fdc_selection!.id);
    if (!food || food.description !== edit.name) return { error: { code: "22023", message: "Food selection changed; search again." }, itemId: null };
    const n = scaleNutrition(food, edit.portion_grams ?? null);
    nutrition = { calories: n.calories, protein_g: n.proteinG, carbs_g: n.carbsG, fat_g: n.fatG,
      fibre_g: n.fibreG, sugar_g: n.sugarG, sodium_mg: n.sodiumMg, micronutrients: n.micronutrients, source_ref: n.sourceRef,record_description:n.recordDescription??null,record_data_type:n.recordDataType??null, food_category: n.foodCategory ?? null };
  }
  const { data, error } = await admin.rpc(nutrition ? "edit_post_item_with_nutrition" : "edit_post_item", { p_post_id: postId, p_user_id: userId,
    p_action: edit.action, p_item_id: edit.item_id ?? null, p_name: edit.name ?? null,
    p_portion_grams: edit.portion_grams ?? null, p_box: edit.box ?? null, ...(nutrition ? { p_nutrition: nutrition } : {}) });
  if (error) return { error, itemId: null };
  // The thread records what changed; a failed note never undoes the edit.
  try {
    const grams=edit.portion_grams??beforeGrams;
    const message=parseCommentMessage(edit.action==='remove'?{code:'editRemoved',values:{name:before}}
      :{code:edit.action==='add'?'editAdded':edit.action==='rename'?'editRenamed':'editPortion',values:{name:edit.name??before,before,grams,amount:edit.portion_amount??null,unit:edit.portion_unit??'g'}});
    await admin.from('post_comments').insert({ post_id:postId,author:'model',body:null,message });
  } catch {
    console.error('Item edit note could not be saved.');
  }
  return { error: null, itemId: data as string | null };
}

export async function getPostDetailCore(supabase: SupabaseClient, postId: string, zone = "UTC", viewerId?:string) {
  const baseFields = "id,user_id,caption,eaten_at,visibility,share_code,status,analysis_initialized_at,servings,source_post_id,created_at,fail_reason,agent_token_id,agent_tokens(name),needs_input,question,active_job_id,deleted_at,show_on_map";
  type PostRow = FeedRow & {visibility:import('@/lib/social/visibility').MealVisibility;analysis_initialized_at:string|null;servings:number;source_post_id:string|null;needs_input:unknown;identify_model:string|null;identify_host:string|null;open_identify_failed:boolean;show_on_map?:boolean};
  // #1102: one read with the identify columns (migration 0032). A failed read fails the page; it is not retried without them.
  const postResult = await supabase.from("posts").select(`${baseFields},identify_model,identify_host,open_identify_failed`).is("deleted_at", null).eq("id",postId).maybeSingle<PostRow>();
  const { data: post, error } = postResult;
  if (error) throw new Error("Meal could not be loaded.");
  if (!post) return null;
  // #1810 Part 2: a grouped meal's page shows every photo and every food in the
  // group. The current post stays the page's anchor for visibility and comments.
  // The owner reads their own group through owner RLS, so a member still
  // processing or in screening does not collapse the owner's meal page to one photo.
  const groupLink = viewerId && viewerId === post.user_id
    ? (await readMealGroupLinks(supabase, [postId])).get(postId) ?? null
    : await readVisibleMealGroupLink(supabase, postId);
  const memberIds = groupLink && groupLink.postIds.length > 1 ? groupLink.postIds : [postId];
  const grouped = memberIds.length > 1;
  const revisionBefore = post.status === "ready" ? await latestRevision(supabase, postId) : null;
  const [mediaResult, currentByPost, memberPosts] = await Promise.all([
    supabase.from("post_media").select("id,post_id,storage_path,kind,not_eaten,width,height,photo_secret").in("post_id", memberIds).eq("kind", "photo").order("position"),
    grouped ? getCurrentItemsForPosts(supabase, memberIds) : getCurrentItems(supabase, postId).then(rows => new Map([[postId, rows]])),
    grouped ? supabase.from("posts").select(FEED_POST_COLUMNS).in("id", memberIds) : Promise.resolve({data: [{id: post.id, user_id: post.user_id, visibility: post.visibility, eaten_at: post.eaten_at, caption: post.caption, status: post.status, share_code: post.share_code, created_at: post.created_at, fail_reason: post.fail_reason, analysis_initialized_at: post.analysis_initialized_at, agent_token_id: post.agent_token_id, agent_tokens: post.agent_tokens}], error: null}),
  ]);
  const { data: mediaRows, error: mediaError } = mediaResult;
  if (mediaError) throw new Error("Meal photo could not be loaded.");
  if (memberPosts.error) throw new Error("Meal could not be loaded.");
  const postById = new Map((memberPosts.data ?? []).map(row => [row.id, row]));
  const mediaByPost = new Map<string, NonNullable<typeof mediaRows>>();
  for (const entry of mediaRows ?? []) {
    if (entry.kind !== "photo") continue;
    const list = mediaByPost.get(entry.post_id) ?? [];
    list.push(entry);
    mediaByPost.set(entry.post_id, list);
  }
  const photoRows = memberIds.flatMap(id => mediaByPost.get(id) ?? []);
  const media = photoRows[0];
  const identification = post.identify_model && post.identify_host ? { model: post.identify_model, host: post.identify_host } : null;
  const current = (currentByPost.get(postId) ?? []);
  const items: DetailItem[] = memberIds.flatMap(id => (currentByPost.get(id) ?? []).map(item => ({
    ...item, box: itemBox(item.box), maskUrl: null, ...(grouped ? {postId: id} : {}),
  })));
  const photos: DetailPhoto[] = photoRows.map(entry=>{
    const member = postById.get(entry.post_id) ?? post;
    const previewUrl=viewerPhotoUrl({owner:member.user_id,viewer:viewerId,post:entry.post_id,media:entry.id,audience:member.visibility,secret:(entry as {photo_secret?:string|null}).photo_secret})??undefined;
    const url=previewUrl;
    if(!url&&entry===media)throw new Error("Meal photo could not be opened.");
    return{id:entry.id,postId:grouped?entry.post_id:undefined,url:url??previewUrl??'',previewUrl,width:entry.width||1,height:entry.height||1,not_eaten:Boolean(entry.not_eaten)};
  });
  const photo=photos[0]??null;
  let card = post.needs_input == null || post.status === "failed"
    ? { ...(await toFeedPost(supabase, post, zone, { items: current, revisionBefore, media: (mediaRows ?? []).filter(row => row.post_id === postId) }, viewerId)) } : null;
  const byId=new Map(photos.map(entry=>[entry.id,entry]));
  const photoSlides:DetailSlide[]=photos.map(entry=>({id:entry.id,postId:grouped?entry.postId:undefined,kind:'photo' as const,url:entry.url,previewUrl:entry.previewUrl,width:entry.width,height:entry.height,not_eaten:entry.not_eaten}));
  let slides:DetailSlide[]=grouped
    ? photoSlides
    : (card?.slides??[]).map(slide=>{
      const original=slide.kind==='photo'?byId.get(slide.id):null;
      return original?{...slide,url:original.url,previewUrl:original.previewUrl,width:original.width,height:original.height}:slide;
    });
  const group = grouped ? {
    groupId: groupLink!.groupId, postIds: memberIds,
    eatenAt: postById.get(memberIds[0])?.eaten_at ?? post.eaten_at,
    caption: memberIds.map(id => postById.get(id)?.caption ?? '').find(text => text.trim().length > 0) ?? post.caption,
  } : null;
  if (grouped && card && groupLink) {
    const mergedCaption=group!.caption;
    const extraMemberRows=memberIds.map(id=>postById.get(id)).filter((row):row is NonNullable<typeof row>=>Boolean(row));
    const memberCards=extraMemberRows.length?await toFeedPosts(supabase,extraMemberRows as FeedRow[],zone,viewerId):[];
    const cardById=new Map(memberCards.map(member=>[member.id,member]));
    const representativeId=memberIds.find(id=>cardById.has(id))??postId;
    const base=cardById.get(representativeId)??card;
    card=mergeGroupedCard(base,groupLink,cardById);
    card={...card,caption:mergedCaption,items:card.items};
    const nonPhoto=(base.slides??[]).filter(slide=>slide.kind!=='photo');
    slides=[...photoSlides,...nonPhoto];
  }
  return {post,photo,photos,slides,items,identification,card,group,
    // Stored/transport wording remains English until #1219; no hydration is invented while it streams.
    cardData:cardDataFromRow({...post,items},'en',{t:cardTranslator('en'),tn:nutritionTranslator('en')})};
}

export async function getPostDetailSecondary(supabase:SupabaseClient,core:NonNullable<Awaited<ReturnType<typeof getPostDetailCore>>>,zone='UTC',mediaStore?:MediaObjects,viewerId?:string){
 const {post,items}=core;
 // Outlines belong to the meal's owner. Another viewer's principal cannot sign
 // the owner's paths, so they get none (as on Supabase). In r2 read mode the
 // owner reads them through the same-origin mask route and nobody signs here;
 // a caller that passes its own store (agents) passes one wrapped by withR2Reads.
 const r2=mediaReadsUseR2(),useMaskRoute=!mediaStore&&viewerId===post.user_id&&r2;
 const paths=items.map(item=>item.mask_path).filter((value):value is string=>Boolean(value));
 const sign=paths.length>0&&!useMaskRoute&&(Boolean(mediaStore)||!r2);
 const [signed,hydration]=await Promise.all([
  sign?(mediaStore ?? await sessionMediaStore(supabase)).signGetMany(paths,3600):Promise.resolve(null),
  getPostHydrationData(supabase,post.user_id,[{id:post.id,eaten_at:post.eaten_at,items}],zone),
 ]);
 if(signed?.error)throw new Error('Meal outlines could not be loaded.');
 const urls=new Map((signed?.data??[]).filter(entry=>entry.signedUrl).map(entry=>[entry.path,entry.signedUrl]));
 const masked=items.map(item=>({...item,maskUrl:item.mask_path
  ? useMaskRoute ? `/api/media/mask/${item.postId ?? post.id}/${item.id}` : urls.get(item.mask_path)??null
  : null}));
 const hydrated=hydration[post.id];
 return{items:masked,hydrated,openFallback:Boolean(post.open_identify_failed&&core.identification?.host==='meta'),isDrink:hydrated.kind==='drink'&&hydrated.drinkSource!=='item',
  cardData:cardDataFromRow({...post,items:masked,...hydrated},'en',{t:cardTranslator('en'),tn:nutritionTranslator('en')})};
}
export type PostDetailSecondaryData=Awaited<ReturnType<typeof getPostDetailSecondary>>;

// API/agent callers compose exactly the same readers as the streaming page.
export async function getPostDetail(supabase:SupabaseClient,postId:string,zone='UTC',mediaStore?:MediaObjects){
 const core=await getPostDetailCore(supabase,postId,zone);if(!core)return null;
 const secondary=await getPostDetailSecondary(supabase,core,zone,mediaStore);
 return{...core,...secondary.hydrated,items:secondary.items,openFallback:secondary.openFallback,isDrink:secondary.isDrink,cardData:secondary.cardData,
  card:core.card?{...core.card,...secondary.hydrated}:null};
}
