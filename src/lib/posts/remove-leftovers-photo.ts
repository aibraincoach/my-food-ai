import type {SupabaseClient} from '@supabase/supabase-js';
import {ioError} from '@/lib/worker/errors';
import {retainedLeftoversReceipt,retainedLeftoversTarget,retainedLeftoversRows} from '@/lib/pipeline/retained-leftovers';
import {requireStoredNutrition,sumNutrition,type CurrentItem,type NutritionRow} from '@/lib/nutrition/totals';
import {mealSummaryMessage,type MealSummaryMessage} from '@/lib/posts/comment-message';
import {approximationLabels} from '@/lib/fdc/approximation-metadata';

type RemovalState={version:string;items:(CurrentItem&{nutrition:NutritionRow|null})[];photos:{id:string;not_eaten:boolean}[];receipts:{id:string;payload:Record<string,unknown>}[];lineage:{id:string;supersedes:string|null}[]};
export async function removeLeftoversPhoto(admin:SupabaseClient,postId:string,userId:string,photoId:string){
 const snapshot=await admin.rpc('leftovers_removal_snapshot',{p_post_id:postId,p_user_id:userId});
 if(snapshot.error)throw ioError('Leftovers state could not be read.',snapshot.error,snapshot.status);
 const state=snapshot.data as RemovalState|null;
 if(!state||!state.photos.some(photo=>photo.id===photoId&&photo.not_eaten))return false;
 if(typeof state.version!=='string'||state.items.length>512||state.lineage.length>512)throw Error('Leftovers history exceeds request bounds.');
 const photos=state.photos.filter(photo=>photo.not_eaten);
 const remaining=photos.filter(photo=>photo.id!==photoId);
 const before=retainedLeftoversReceipt(photos,state.receipts);
 const after=retainedLeftoversReceipt(remaining,state.receipts);
 let rows:Awaited<ReturnType<typeof retainedLeftoversRows>>|null=null,message:MealSummaryMessage|null=null;
 if(before?.receipt.id!==after?.receipt.id){
  const target=retainedLeftoversTarget(remaining,state.receipts);
  const current=state.items.map(item=>{if(!item.nutrition)throw Error('Meal nutrition is unavailable.');return {...item,...requireStoredNutrition(item.nutrition)};});
  const history=new Map(state.lineage.map(row=>[row.id,row]));
  const lineage=new Map<string,Set<string>>();
  for(const item of current){
   const seen=new Set<string>();let id:string|null=item.id;
   while(id){if(seen.has(id)||seen.size>=128)throw Error('The retained meal lineage is invalid.');seen.add(id);const row=history.get(id);if(!row)throw Error('The retained meal lineage is incomplete.');id=row.supersedes;}
   lineage.set(item.id,seen);
  }
  rows=await retainedLeftoversRows(admin,postId,current,target,lineage);
  const restored=rows.map(row=>({...row,...row.nutrition}));
  const summary=mealSummaryMessage(sumNutrition(restored),approximationLabels(restored),restored.map(item=>({name:item.name,sourceRef:item.source_ref})));
  message={code:'mealSummary',values:{...summary.values,kind:'removal',removal:{kind:'removedLeftovers'}} as MealSummaryMessage['values']};
 }
 const result=await admin.rpc('remove_leftovers_snapshot',{p_post_id:postId,p_user_id:userId,p_photo_id:photoId,p_version:state.version,p_target_job_id:after?.receipt.id??null,p_items:rows,p_message:message});
 if(result.error)throw ioError('Leftovers photo could not be removed.',result.error,result.status);
 return result.data===true;
}
