import type {SupabaseClient} from '@supabase/supabase-js';

// Service layer for #1810 Part 2 suggestions, automatic joining, the past-day
// question, settings and the one-per-sitting notification.

export type GroupSuggestionResult =
 | {ok:true; action:'none'}
 | {ok:true; action:'suggest'; anchorPostId:string; postIds:string[]; count:number}
 | {ok:true; action:'join'; groupId:string; postIds:string[]}
 | {ok:false; reason:'invalid'|'not_found'|'unavailable'};

type RpcError={code?:string;message?:string};
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ids=(value:unknown):string[]=>Array.isArray(value)&&value.every(id=>typeof id==='string'&&uuid.test(id))?value as string[]:[];
const failure=(error:RpcError):GroupSuggestionResult=>({ok:false,reason:error.code==='42501'?'not_found':error.code==='22023'?'invalid':'unavailable'});

function parseSuggestion(data:unknown):GroupSuggestionResult{
 if(!data||typeof data!=='object')return {ok:false,reason:'unavailable'};
 const row=data as Record<string,unknown>;
 if(row.ok!==true)return {ok:false,reason:'unavailable'};
 const action=row.action;
 if(action==='none')return {ok:true,action:'none'};
 if(action==='suggest'){
  const postIds=ids(row.post_ids);const anchor=typeof row.anchor_post_id==='string'&&uuid.test(row.anchor_post_id)?row.anchor_post_id:null;
  const count=Number(row.count);
  if(!anchor||postIds.length<3||postIds[0]!==anchor||!Number.isSafeInteger(count)||count!==postIds.length)return {ok:false,reason:'unavailable'};
  return {ok:true,action:'suggest',anchorPostId:anchor,postIds,count};
 }
 if(action==='join'){
  const postIds=ids(row.post_ids);const groupId=typeof row.group_id==='string'&&uuid.test(row.group_id)?row.group_id:null;
  if(!groupId||postIds.length<2)return {ok:false,reason:'unavailable'};
  return {ok:true,action:'join',groupId,postIds};
 }
 return {ok:false,reason:'unavailable'};
}

/** Worker hook after markReady: photo meals without not-eaten companions, only when grouping is enabled. */
export async function suggestAfterReadyIfPhoto(db:SupabaseClient,postId:string):Promise<void>{
 if(!uuid.test(postId))return;
 const {data:photos,error:photoError}=await db.from('post_media').select('not_eaten').eq('post_id',postId).eq('kind','photo');
 if(photoError||!photos?.length||photos.some(row=>row.not_eaten))return;
 const {data:post}=await db.from('posts').select('status,render_time_zone,user_id').eq('id',postId).maybeSingle();
 if(post?.status!=='ready'||typeof post.user_id!=='string')return;
 const {data:profile}=await db.from('profiles').select('group_suggestions_enabled').eq('id',post.user_id).maybeSingle();
 if(profile?.group_suggestions_enabled!==true)return;
 const zone=typeof post.render_time_zone==='string'&&post.render_time_zone?post.render_time_zone:'UTC';
 try{await suggestAfterPhoto(db,postId,zone);}catch{/* optional grouping */}
}

/** After a photo post becomes ready: join the sitting's open group, ask from the 3rd photo, or nothing. */
export async function suggestAfterPhoto(db:SupabaseClient,postId:string,timeZone='UTC'):Promise<GroupSuggestionResult>{
 if(!uuid.test(postId)||typeof timeZone!=='string'||!timeZone)return {ok:false,reason:'invalid'};
 const {data,error}=await db.rpc('suggest_meal_group',{p_post_id:postId,p_time_zone:timeZone});
 if(error)return failure(error as RpcError);
 return parseSuggestion(data);
}

/** The one-time question on an older day's page. */
export async function dayGroupSuggestion(db:SupabaseClient,day:string,timeZone='UTC'):Promise<GroupSuggestionResult>{
 if(!/^\d{4}-\d{2}-\d{2}$/.test(day)||typeof timeZone!=='string'||!timeZone)return {ok:false,reason:'invalid'};
 const {data,error}=await db.rpc('day_meal_group_suggestion',{p_day:day,p_time_zone:timeZone});
 if(error)return failure(error as RpcError);
 return parseSuggestion(data);
}

/** "Keep separate": never ask again for this sitting. */
export async function dismissGroupSuggestion(db:SupabaseClient,anchorPostId:string):Promise<{ok:boolean;reason?:string}>{
 if(!uuid.test(anchorPostId))return {ok:false,reason:'invalid'};
 const {error}=await db.rpc('dismiss_meal_group_suggestion',{p_anchor_post_id:anchorPostId});
 return error?{ok:false,reason:(error as RpcError).code==='42501'?'not_found':'unavailable'}:{ok:true};
}

export async function answerGroupQuestion(db:SupabaseClient,anchorPostId:string):Promise<boolean>{
 if(!uuid.test(anchorPostId))return false;
 const {data,error}=await db.rpc('answer_meal_group_question',{p_anchor_post_id:anchorPostId});
 return !error&&data===true;
}

export interface MealGroupSettings{suggestions:boolean;notify:boolean}
export async function saveMealGroupSettings(db:SupabaseClient,settings:MealGroupSettings):Promise<{ok:boolean;reason?:string}>{
 if(typeof settings?.suggestions!=='boolean'||typeof settings?.notify!=='boolean')return {ok:false,reason:'invalid'};
 const {data,error}=await db.rpc('set_meal_group_settings',{p_suggestions:settings.suggestions,p_notify:settings.notify});
 if(error)return {ok:false,reason:'unavailable'};
 return {ok:data===true};
}

export interface DueGroupNotification{id:string;userId:string;anchorPostId:string;postIds:string[];lastPhotoAt:string;dueAt:string}

export async function readDueGroupNotifications(db:SupabaseClient):Promise<DueGroupNotification[]>{
 const {data,error}=await db.rpc('due_meal_group_notifications',{p_limit:20});
 if(error)return [];
 if(!Array.isArray(data))return [];
 return (data as Record<string,unknown>[]).flatMap(row=>{
  const id=typeof row.id==='string'?row.id:null, userId=typeof row.user_id==='string'?row.user_id:null;
  const anchor=typeof row.anchor_post_id==='string'?row.anchor_post_id:null;
  const postIds=ids(row.post_ids);
  if(!id||!userId||!anchor||postIds.length<3||typeof row.last_photo_at!=='string'||typeof row.due_at!=='string')return [];
  return [{id,userId,anchorPostId:anchor,postIds,lastPhotoAt:row.last_photo_at,dueAt:row.due_at}];
 });
}

export async function markGroupNotificationSent(db:SupabaseClient,id:string):Promise<boolean>{
 if(!uuid.test(id))return false;
 const {data,error}=await db.rpc('mark_meal_group_notification_sent',{p_id:id});
 return !error&&data===true;
}

export interface SentGroupNotification{id:string;anchorPostId:string;postIds:string[];count:number;sentAt:string}

/** Grouping questions shown in Notifications: only sent, still unanswered. */
export async function readSentGroupNotifications(db:SupabaseClient):Promise<SentGroupNotification[]>{
 const {data,error}=await db.rpc('read_meal_group_notifications');
 if(error||!Array.isArray(data))return [];
 return (data as Record<string,unknown>[]).flatMap(row=>{
  const id=typeof row.id==='string'?row.id:null,anchor=typeof row.anchor_post_id==='string'?row.anchor_post_id:null;
  const postIds=ids(row.post_ids),count=Number(row.count);
  if(!id||!anchor||postIds.length<3||!Number.isSafeInteger(count)||count!==postIds.length||typeof row.sent_at!=='string')return [];
  return [{id,anchorPostId:anchor,postIds,count,sentAt:row.sent_at}];
 });
}

function parseClaimedNotice(data:unknown):DueGroupNotification|null{
 if(!data||typeof data!=='object')return null;
 const row=data as Record<string,unknown>;
 const id=typeof row.id==='string'?row.id:null;
 const userId=typeof row.user_id==='string'?row.user_id:null;
 const anchor=typeof row.anchor_post_id==='string'?row.anchor_post_id:null;
 const postIds=ids(row.post_ids);
 if(!id||!userId||!anchor||postIds.length<3||typeof row.last_photo_at!=='string'||typeof row.due_at!=='string')return null;
 return {id,userId,anchorPostId:anchor,postIds,lastPhotoAt:row.last_photo_at,dueAt:row.due_at};
}

const MAX_GROUP_NOTIFICATION_CLAIMS_PER_TICK=20;

/** Sends each due sitting notification once through the injected push sender. */
export async function sendDueGroupNotifications(
 db:SupabaseClient,
 send:(notice:DueGroupNotification)=>Promise<number>,
):Promise<number>{
 let sent=0;
 for(let claims=0;claims<MAX_GROUP_NOTIFICATION_CLAIMS_PER_TICK;claims++){
  const{data,error}=await db.rpc('claim_due_meal_group_notification');
  if(error||!data)return sent;
  const notice=parseClaimedNotice(data);
  if(!notice)return sent;
  try{
   const delivered=await send(notice);
   if(delivered>0&&await markGroupNotificationSent(db,notice.id))sent++;
   // Zero delivery or send errors keep send_claimed_at set; the 15-minute claim window backs off retries.
  }catch{/* claim backoff */}
 }
 return sent;
}
