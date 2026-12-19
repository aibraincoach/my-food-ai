import {publishAuthoredPost} from '@/lib/posts/author-locale';
import type {Locale} from '@/i18n/locales';
import {serviceMediaStore} from '@/lib/media/store/supabase-server';
import {withR2Reads} from '@/lib/media/store/read-server';
import {captureZone} from '@/lib/posts/capture-zone';
import {commentText} from '@/lib/posts/comment-message';
import {AGENT_LIMITS,AGENT_SUCCESS,AGENT_ERROR_STATUS} from './contract';
import {nutritionTranslator} from '@/i18n/nutrition';
// #1219 boundary: agent summaries retain their approved English API contract.
const locale='en',tn=nutritionTranslator(locale);
import { createAdminClient } from '@/lib/supabase/admin';
import { getPostCard, getPostCards, type FeedPost } from '@/lib/posts/feed';
import { getPostDetail, isUuid } from '@/lib/posts/items';
import { summaryLine } from '@/lib/posts/summary-line';
import { sumNutrition, UNNAMED_ITEM } from '@/lib/nutrition/totals';
import { validEatenAt } from '@/lib/posts/eaten-at';
import { AgentError, requireAgentWrite, type AgentIdentity } from './tokens';
import type { SupabaseClient } from '@supabase/supabase-js';
export type AgentArgs = Record<string, unknown>;
type MealRecord = Pick<FeedPost, 'id' | 'caption' | 'eaten_at' | 'status' | 'items'> & Partial<FeedPost>;
const agentTotals=(items:FeedPost['items'])=>{const totals=sumNutrition(items);return {...totals,...(totals.missing?{missing:Object.fromEntries(Object.entries(totals.missing).map(([key,names])=>[key,names?.map(name=>name===UNNAMED_ITEM?tn('anItem'):name)]))}:{})};};
const record = (post: MealRecord) => ({ id: post.id, caption: post.caption, eaten_at: post.eaten_at, status: post.status,
  ...(post.status === 'ready' ? { totals: agentTotals(post.items), summary: summaryLine(post as FeedPost,tn,locale, post.drink) } : {}) });
export function mealInput(input: AgentArgs, now = Date.now()): { caption: string; eaten_at: string; time_zone?:string } {
  if (!input || typeof input !== 'object' || typeof input.caption !== 'string' || !input.caption.trim() || input.caption.length > AGENT_LIMITS.caption || input.caption.includes('\0')) throw new AgentError("route_c88c8ae8515e");
  if (input.eaten_at !== undefined && (typeof input.eaten_at !== 'string' || !/^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:\d{2})$/.test(input.eaten_at))) throw new AgentError("route_9ab6fd52348f");
  const eaten_at = input.eaten_at === undefined ? new Date(now).toISOString() : validEatenAt(input.eaten_at, now);
  if (!eaten_at || Date.parse(eaten_at) > now) throw new AgentError("route_f6ff28f5e782");
  const time_zone=input.time_zone===undefined?undefined:captureZone(input.time_zone);
  if(time_zone===null)throw new AgentError('captureZoneRequired');
  return { caption: input.caption.trim(), eaten_at,...(time_zone?{time_zone}:{}) };
}
async function owned(db: SupabaseClient, identity: AgentIdentity, id: unknown) {
  if (!isUuid(id)) throw new AgentError("route_e3ebaa16dd9d", AGENT_ERROR_STATUS.notFound);
  const { data, error } = await db.from('posts').select('id').is("deleted_at", null).eq('id', id).eq('user_id', identity.userId).maybeSingle();
  if (error) throw new AgentError("route_1e0443a0f2c1", AGENT_ERROR_STATUS.unavailable);
  if (!data) throw new AgentError("route_e3ebaa16dd9d", AGENT_ERROR_STATUS.notFound);
  return id as string;
}
async function activity(db: SupabaseClient, identity: AgentIdentity, action: 'read' | 'listed' | 'corrected', postId?: string, count?: number) {
  const { error } = await db.from('agent_activity').insert({ token_id: identity.tokenId, user_id: identity.userId, action, post_id: postId ?? null, meal_count: count ?? null });
  if (error) throw new AgentError("route_a5adf0a4e619", AGENT_ERROR_STATUS.unavailable);
}
export async function logMeal(identity: AgentIdentity, input: AgentArgs, db: SupabaseClient = createAdminClient(),authorLocale:Locale='en') {
  requireAgentWrite(identity);
  const meal = mealInput(input);
  let zone=meal.time_zone;
  if(zone===undefined){
    // Inherit the latest recorded capture zone, never the server's local zone.
    // Null legacy rows and deleted meals cannot supply a capture zone.
    const prior=await db.from('posts').select('render_time_zone').eq('user_id',identity.userId).is('deleted_at',null).not('render_time_zone','is',null)
      .order('created_at',{ascending:false}).order('id',{ascending:false}).limit(1).maybeSingle();
    if(prior.error)throw new AgentError('route_1e0443a0f2c1',503);
    zone=captureZone(prior.data?.render_time_zone)??undefined;
    if(!zone)throw new AgentError('captureZoneRequired',400);
  }
  const { data: id, error } = await publishAuthoredPost(db,'agent', { p_user_id: identity.userId, p_token_id: identity.tokenId, p_caption: meal.caption, p_eaten_at: meal.eaten_at,p_render_zone:zone },authorLocale);
  if(error?.code==='PT403')throw new AgentError('agentReadOnly',403);
  if(error?.code==='PT400')throw new AgentError('captureZoneRequired',400);
  if (error || typeof id !== 'string') throw new AgentError(error?.code === '42501' ? "route_9ebe5656058e" : "route_c31449d6d045", error?.code === '42501' ? 401 : 503);
  return { id, ...meal,time_zone:zone, status: 'queued' };
}
export async function listMeals(identity: AgentIdentity, input: AgentArgs, db: SupabaseClient = createAdminClient()) {
  const limit = input.limit ?? AGENT_LIMITS.listDefault;
  if (!Number.isInteger(limit) || Number(limit) < AGENT_LIMITS.listMinimum || Number(limit) > AGENT_LIMITS.listMaximum) throw new AgentError("route_644b13e9d68e");
  const date = (value: unknown) => {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}(?:T.*)?$/.test(value) || !Number.isFinite(Date.parse(value))) throw new AgentError("route_9588923e9714");
    return new Date(value).toISOString();
  };
  const from = input.from === undefined ? undefined : date(input.from);
  const to = input.to === undefined ? undefined : date(input.to);
  if (from && to && from > to) throw new AgentError("route_9588923e9714");
  let query = db.from('posts').select('id,caption,eaten_at,status').is("deleted_at", null).eq('user_id', identity.userId).order('eaten_at', { ascending: false }).order('id', { ascending: false }).limit(Number(limit));
  if (from) query = query.gte('eaten_at', from);
  if (to) query = query.lt('eaten_at', to);
  const { data, error } = await query;
  if (error) throw new AgentError("route_077b160e9e33", 503);
  const posts = await getPostCards(db, (data ?? []).map(row => row.id), 'UTC');
  const byId = new Map(posts.map(post => [post.id, post]));
  const meals = (data ?? []).map(row => record(byId.get(row.id) ?? { ...row, items: [] }));
  await activity(db, identity, 'listed', undefined, meals.length);
  return { meals };
}
export async function getMeal(identity: AgentIdentity, id: unknown, db: SupabaseClient = createAdminClient()) {
  const postId = await owned(db, identity, id);
  const [post, detail, thread] = await Promise.all([getPostCard(db, postId, 'UTC'), getPostDetail(db, postId, 'UTC', await withR2Reads(serviceMediaStore(db))),
    db.from('post_comments').select('id,author,body,message,created_at').eq('post_id', postId).order('created_at')]);
  if (!detail) throw new AgentError("route_e3ebaa16dd9d", 404);
  if (thread.error) throw new AgentError("route_430f651d1ea0", 503);
  await activity(db, identity, 'read', postId);
  const meal = post ?? { ...detail.post, items: detail.items, drink: detail.drink, kind: detail.kind, dayHydration: detail.dayHydration, foodWaterMl: detail.foodWaterMl };
  // #1781 unit 37 / #1807 amendment: an agent gets no outline or mask fields.
  const items = detail.items.map(item=>{const {box:_box,maskUrl:_maskUrl,mask_path:_maskPath,...clean}=item as typeof item&{mask_path?:string|null};void _box;void _maskUrl;void _maskPath;return clean;});
  return { ...record(meal), items, thread: thread.data.map(({message,...row})=>({...row,body:commentText({...row,message},tn,locale)})) };
}
export async function correctMeal(identity: AgentIdentity, id: unknown, text: unknown, db: SupabaseClient = createAdminClient()) {
  requireAgentWrite(identity);
  const postId = await owned(db, identity, id);
  if (typeof text !== 'string' || !text.trim() || text.length > AGENT_LIMITS.correction || text.includes('\0')) throw new AgentError("route_8d4ba958c623");
  const { data, error } = await db.rpc('agent_correct_meal', { p_post_id: postId, p_user_id: identity.userId,p_token_id:identity.tokenId, p_text: text.trim() });
  if(error?.code==='PT403')throw new AgentError('agentReadOnly',403);
  if(error?.code==='PT401')throw new AgentError('route_9ebe5656058e',401);
  if (error) throw new AgentError("route_57691a365e05", error.code === '42501' ? AGENT_ERROR_STATUS.notFound : AGENT_ERROR_STATUS.unavailable);
  // The shared comment writer and agent activity commit under one token fence.
  return { id: postId, comment: data, status: 'queued' };
}
export async function callTool(identity: AgentIdentity, name: unknown, args: AgentArgs,authorLocale:Locale='en') {
  switch (name) {
    case 'log_meal': requireAgentWrite(identity); return logMeal(identity,args,createAdminClient(),authorLocale);
    case 'list_meals': return listMeals(identity, args);
    case 'get_meal': return getMeal(identity, args.id);
    case 'correct_meal': requireAgentWrite(identity); return correctMeal(identity, args.id, args.text);
    default: throw new AgentError("route_31ddb0abd2ff");
  }
}

/** The HTTP routes use these success statuses; the public schema uses the same operation declarations. */
export const AGENT_HTTP = {
 list_meals:{method:'get',path:'/api/agent/meals',status:AGENT_SUCCESS.list_meals,errors:[AGENT_ERROR_STATUS.invalid,AGENT_ERROR_STATUS.unauthorized,AGENT_ERROR_STATUS.rateLimited,AGENT_ERROR_STATUS.internal,AGENT_ERROR_STATUS.unavailable]},
 log_meal:{method:'post',path:'/api/agent/meals',status:AGENT_SUCCESS.log_meal,errors:[AGENT_ERROR_STATUS.forbidden,AGENT_ERROR_STATUS.invalid,AGENT_ERROR_STATUS.unauthorized,AGENT_ERROR_STATUS.tooLarge,AGENT_ERROR_STATUS.rateLimited,AGENT_ERROR_STATUS.internal,AGENT_ERROR_STATUS.unavailable]},
 get_meal:{method:'get',path:'/api/agent/meals/{id}',status:AGENT_SUCCESS.get_meal,errors:[AGENT_ERROR_STATUS.unauthorized,AGENT_ERROR_STATUS.notFound,AGENT_ERROR_STATUS.rateLimited,AGENT_ERROR_STATUS.internal,AGENT_ERROR_STATUS.unavailable]},
 correct_meal:{method:'post',path:'/api/agent/meals/{id}',status:AGENT_SUCCESS.correct_meal,errors:[AGENT_ERROR_STATUS.forbidden,AGENT_ERROR_STATUS.invalid,AGENT_ERROR_STATUS.unauthorized,AGENT_ERROR_STATUS.notFound,AGENT_ERROR_STATUS.tooLarge,AGENT_ERROR_STATUS.rateLimited,AGENT_ERROR_STATUS.internal,AGENT_ERROR_STATUS.unavailable]},
} as const;
