import type {PhotoCredit} from './examples';
import type {SupabaseClient} from '@supabase/supabase-js';
import {toFeedItems,type CardNutritionItem} from '@/lib/posts/feed';
import {storedDisplayName} from './display-name';
import type {MealVisibility} from './visibility';
import type {FollowNews} from './follow-news';
import type {SharedNumbers} from './shared-numbers';
import {withMealEngagement,type MealEngagement} from './engagement';
import {groupSocialCards} from './groups';
import {collectGroupedCards, groupedPageNext, type RawPageRow} from './paging';
const socialPageSize = 20;

export interface SharedCard extends Partial<MealEngagement> {
 id:string;
 example?:boolean;
 share_code?:string;
 handle:string;
 avatar_url:string|null;
 eaten_at:string;
 caption:string;
 visibility:MealVisibility;
 photos:{url:string;width:number|null;height:number|null;not_eaten:boolean;credit?:PhotoCredit|null}[];
 items:CardNutritionItem[];
 /** #2019: how the numbers stand, and the frames of photos still being checked. Absent from an older database. */
 numbers?:SharedNumbers;
 pending_photos?:{width:number|null;height:number|null}[];
 /** #1810: this card stands for a group of photos taken as one meal. */
 group?:{id:string;postIds:string[]};
}
export interface SocialCardPage {cards:SharedCard[];next:string|null}

function socialBatch(db:SupabaseClient,authorHandle?:string){
 return async(cursor:RawPageRow|null,limit:number):Promise<SharedCard[]>=>{
  const {data,error}=await db.rpc('read_social_cards',{
   p_post_id:null,p_before_eaten:cursor?.eaten_at??null,p_before_id:cursor?.id??null,p_limit:limit,
   ...(authorHandle?{p_author_handle:authorHandle}:{}),
  });
  if(error)throw new Error('Shared meals could not be read.');
  return socialCards(data);
 };
}

function profileBatch(db:SupabaseClient,authorHandle:string){
 return async(cursor:RawPageRow|null,limit:number):Promise<SharedCard[]>=>{
  const {data,error}=await db.rpc('read_profile_cards',{
   p_author_handle:authorHandle,p_before_eaten:cursor?.eaten_at??null,
   p_before_id:cursor?.id??null,p_limit:limit,
  });
  if(error)throw new Error('Shared meals could not be read.');
  return socialCards(data);
 };
}

/** One page of a friends list plus its cursor; the cursor survives the pass cap. */
export async function readSocialCardPage(db:SupabaseClient,options:{before?:string;limit?:number;authorHandle?:string}={}):Promise<SocialCardPage>{
 const limit=Math.max(1,Math.min(socialPageSize,Math.trunc(options.limit??socialPageSize)||socialPageSize));
 const result=await collectGroupedCards({
  before:options.before,target:limit+1,batchSize:limit+1,
  readBatch:socialBatch(db,options.authorHandle),group:raw=>groupSocialCards(db,raw),
 });
 return {cards:await enrichSocialPage(db,result.cards.slice(0,limit)),next:groupedPageNext(result,limit)};
}

/** One page of a person's shared meals plus its cursor; the cursor survives the pass cap. */
export async function readProfileCardPage(db:SupabaseClient,authorHandle:string,before?:string,signedOut=false):Promise<SocialCardPage>{
 const limit=socialPageSize;
 const result=await collectGroupedCards({
  before,target:limit+1,batchSize:limit+1,
  readBatch:profileBatch(db,authorHandle),group:raw=>groupSocialCards(db,raw,signedOut),
 });
 return {cards:await enrichSocialPage(db,result.cards.slice(0,limit)),next:groupedPageNext(result,limit)};
}

/** The list and detail share one DB projection. No owner-only table is read. */
export async function readSocialCards(db:SupabaseClient,options:{postId?:string;before?:string;limit?:number;authorHandle?:string}={}):Promise<SharedCard[]>{
 const limit=options.limit??socialPageSize;
 if(options.postId){
  // A single-photo share link (postId) always shows only its own photo.
  const {data,error}=await db.rpc('read_social_cards',{p_post_id:options.postId,p_before_eaten:null,p_before_id:null,p_limit:limit,...(options.authorHandle?{p_author_handle:options.authorHandle}:{})});
  if(error)throw new Error('Shared meals could not be read.');
  return enrichSocialPage(db,socialCards(data));
 }
 // A group shows once, so keep reading raw batches until enough cards are found.
 const result=await collectGroupedCards({
  before:options.before,target:limit,batchSize:limit,
  readBatch:socialBatch(db,options.authorHandle),group:raw=>groupSocialCards(db,raw),
 });
 return enrichSocialPage(db,result.cards.slice(0,limit));
}

export async function readProfileCards(db:SupabaseClient,authorHandle:string,before?:string):Promise<SharedCard[]>{
 const limit=socialPageSize+1;
 const result=await collectGroupedCards({
  before,target:limit,batchSize:limit,
  readBatch:profileBatch(db,authorHandle),group:raw=>groupSocialCards(db,raw),
 });
 return enrichSocialPage(db,result.cards.slice(0,limit));
}

async function enrichSocialPage(db:SupabaseClient,cards:SharedCard[]):Promise<SharedCard[]>{
 // Keep the lookahead for pagination and enrich only the displayed cards.
 const page=await withMealEngagement(db,cards.slice(0,socialPageSize));
 return [...page,...cards.slice(socialPageSize)];
}

function socialCards(data:unknown):SharedCard[]{
 if(!Array.isArray(data))throw new Error('Shared meal response is invalid.');
 // Only the validated descriptor crosses the app boundary, never raw nutrition references.
 return (data as SharedCard[]).map(card=>({...card,items:toFeedItems(card.items).map(item=>({...item,micronutrients:item.micronutrients??[]}))}));
}

/** Everything Home and Notifications show about follows; null when it can't be read. */
export async function readFollowNews(db:SupabaseClient):Promise<FollowNews[]|null>{
 const {data,error}=await db.rpc('follow_news');
 return error||!Array.isArray(data)?null:data as FollowNews[];
}
export type SocialPerson={display_name:string|null;handle:string;avatar_url:string|null;followers:number;following:number;meals:number;follow_state:'self'|'pending'|'accepted'|null;example:boolean;follows_you?:boolean;follow_back?:'at_once'|'request'|null};
export async function readSocialPerson(db:SupabaseClient,handle:string,signedIn=true):Promise<SocialPerson|null>{
 const {data,error}=await db.rpc(signedIn?'social_person':'read_public_profile_person',{p_handle:handle});if(error)throw Error('Person could not be read.');if(!Array.isArray(data)||data.length>1)throw Error('Invalid person response');if(data[0]&&(!storedDisplayName(data[0].display_name)||typeof data[0].example!=='boolean'))throw Error('Invalid person response');return data[0]??null;
}
