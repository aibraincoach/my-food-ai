import type {PhotoCredit} from './examples';
import type {SupabaseClient} from '@supabase/supabase-js';
import {toFeedItems,type CardNutritionItem} from '@/lib/posts/feed';
import {parseFeedCursor} from '@/lib/posts/feed-cursor';
import {storedDisplayName} from './display-name';
import type {MealVisibility} from './visibility';
import {withMealEngagement,type MealEngagement} from './engagement';
import {groupSocialCards} from './groups';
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
 /** #1810: this card stands for a group of photos taken as one meal. */
 group?:{id:string;postIds:string[]};
}
/** The list and detail share one DB projection. No owner-only table is read. */
export async function readSocialCards(db:SupabaseClient,options:{postId?:string;before?:string;limit?:number;authorHandle?:string}={}):Promise<SharedCard[]>{
 const cursor=options.before?parseFeedCursor(options.before):null;
 const {data,error}=await db.rpc('read_social_cards',{
  p_post_id:options.postId??null,p_before_eaten:cursor?.eaten_at??null,
  p_before_id:cursor?.id??null,p_limit:options.limit??socialPageSize,
  ...(options.authorHandle?{p_author_handle:options.authorHandle}:{}),
 });
 if(error)throw new Error('Shared meals could not be read.');
 // A single-photo share link (postId) always shows only its own photo.
 const cards=socialCards(data);
 return enrichSocialPage(db,options.postId?cards:await groupSocialCards(db,cards));
}

export async function readProfileCards(db:SupabaseClient,authorHandle:string,before?:string):Promise<SharedCard[]>{
 const cursor=before?parseFeedCursor(before):null;
 const {data,error}=await db.rpc('read_profile_cards',{
  p_author_handle:authorHandle,p_before_eaten:cursor?.eaten_at??null,
  p_before_id:cursor?.id??null,p_limit:socialPageSize+1,
 });
 if(error)throw new Error('Shared meals could not be read.');
 return enrichSocialPage(db,await groupSocialCards(db,socialCards(data)));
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

export type SocialPerson={display_name:string|null;handle:string;avatar_url:string|null;followers:number;following:number;meals:number;follow_state:'self'|'pending'|'accepted'|null;example:boolean};
export async function readSocialPerson(db:SupabaseClient,handle:string,signedIn=true):Promise<SocialPerson|null>{
 const {data,error}=await db.rpc(signedIn?'social_person':'read_public_profile_person',{p_handle:handle});if(error)throw Error('Person could not be read.');if(!Array.isArray(data)||data.length>1)throw Error('Invalid person response');if(data[0]&&(!storedDisplayName(data[0].display_name)||typeof data[0].example!=='boolean'))throw Error('Invalid person response');return data[0]??null;
}
