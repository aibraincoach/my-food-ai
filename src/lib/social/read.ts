import type {SupabaseClient} from '@supabase/supabase-js';
import type {CardNutritionItem} from '@/lib/posts/feed';
import {parseFeedCursor} from '@/lib/posts/feed-cursor';
import type {MealVisibility} from './visibility';
export interface SharedCard {
 id:string;
 handle:string;
 avatar_url:string|null;
 eaten_at:string;
 caption:string;
 visibility:MealVisibility;
 photos:{url:string;width:number|null;height:number|null;not_eaten:boolean}[];
 items:CardNutritionItem[];
}
/** The list and detail share one DB projection. No owner-only table is read. */
export async function readSocialCards(db:SupabaseClient,options:{postId?:string;before?:string;limit?:number}={}):Promise<SharedCard[]>{
 const cursor=options.before?parseFeedCursor(options.before):null;
 const {data,error}=await db.rpc('read_social_cards',{
  p_post_id:options.postId??null,p_before_eaten:cursor?.eaten_at??null,
  p_before_id:cursor?.id??null,p_limit:options.limit??20,
 });
 if(error)throw new Error('Shared meals could not be read.');
 if(!Array.isArray(data))throw new Error('Shared meal response is invalid.');
 return data as SharedCard[];
}
