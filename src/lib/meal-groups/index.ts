import type {SupabaseClient} from '@supabase/supabase-js';

/** Service layer for meal groups: link close photos into one meal. */
export type MealGroupOutcome =
 | {ok:true; groupId:string|null; joined?:number; removed?:number; split?:boolean}
 | {ok:false; reason:'not_found'|'conflict'|'invalid'|'unavailable'};

type RpcError={code?:string;message?:string};
function failure(error:RpcError):MealGroupOutcome{
 if(error.code==='42501')return {ok:false,reason:'not_found'};
 if(error.code==='PT409')return {ok:false,reason:'conflict'};
 if(error.code==='22023')return {ok:false,reason:'invalid'};
 return {ok:false,reason:'unavailable'};
}
const text=(value:unknown):string|null=>typeof value==='string'?value:null;

export async function groupMeals(db:SupabaseClient,userId:string,postIds:string[],timeZone='UTC'):Promise<MealGroupOutcome>{
 if(!userId||!Array.isArray(postIds)||postIds.length<2||postIds.some(id=>typeof id!=='string'||!id))return {ok:false,reason:'invalid'};
 const {data,error}=await db.rpc('group_meals',{p_post_ids:postIds,p_time_zone:timeZone});
 if(error)return failure(error as RpcError);
 const row=(data??{}) as {ok?:boolean;group_id?:unknown;joined?:unknown};
 if(row.ok!==true)return {ok:false,reason:'unavailable'};
 return {ok:true,groupId:text(row.group_id),joined:Number(row.joined??0)};
}
export async function joinMealGroup(db:SupabaseClient,userId:string,groupId:string,postId:string,timeZone='UTC'):Promise<MealGroupOutcome>{
 if(!userId||!groupId||!postId)return {ok:false,reason:'invalid'};
 const {data,error}=await db.rpc('join_meal_group',{p_group_id:groupId,p_post_id:postId,p_time_zone:timeZone});
 if(error)return failure(error as RpcError);
 const row=(data??{}) as {ok?:boolean;group_id?:unknown;joined?:unknown};
 if(row.ok!==true)return {ok:false,reason:'unavailable'};
 return {ok:true,groupId:text(row.group_id),joined:Number(row.joined??0)};
}
export async function removeMealFromGroup(db:SupabaseClient,userId:string,postId:string):Promise<MealGroupOutcome>{
 if(!userId||!postId)return {ok:false,reason:'invalid'};
 const {data,error}=await db.rpc('remove_meal_from_group',{p_post_id:postId});
 if(error)return failure(error as RpcError);
 const row=(data??{}) as {ok?:boolean;group_id?:unknown;removed?:unknown};
 if(row.ok!==true)return {ok:false,reason:'unavailable'};
 return {ok:true,groupId:text(row.group_id),removed:Number(row.removed??0)};
}
export async function splitMealGroup(db:SupabaseClient,userId:string,groupId:string,timeZone='UTC'):Promise<MealGroupOutcome>{
 if(!userId||!groupId)return {ok:false,reason:'invalid'};
 const {data,error}=await db.rpc('split_meal_group',{p_group_id:groupId,p_time_zone:timeZone});
 if(error)return failure(error as RpcError);
 const row=(data??{}) as {ok?:boolean;split?:unknown};
 if(row.ok!==true)return {ok:false,reason:'unavailable'};
 return {ok:true,groupId:null,split:row.split===true};
}
