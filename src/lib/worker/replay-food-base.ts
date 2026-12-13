import {retainedLeftoversReceipt} from '@/lib/pipeline/retained-leftovers';
import {releaseLoadedPhotos} from '@/lib/pipeline/photo-loader';
import {ioError} from '@/lib/worker/io-error';
import type {SupabaseClient} from '@supabase/supabase-js';
import type {CurrentItem,NutritionLike,StoredNutrient} from '@/lib/nutrition/totals';
import type {readWorkerComments} from '@/lib/posts/worker-comments';

export async function replayFoodBase(admin:SupabaseClient,postId:string,initial:CurrentItem[],comments:Awaited<ReturnType<typeof readWorkerComments>>,photos:{id:string;storage_path:string}[],ownerId:string){
 await releaseLoadedPhotos();
 const {replayCorrection}=await import('./jobs/correct');
 const {replayRemainder}=await import('./jobs/remainder');
 let items=initial;
 const {isOwnedPhotoPath}=await import('@/lib/media/paths');
 type RebuiltRow=Pick<CurrentItem,'name'|'portion_text'|'portion_grams'|'box'|'mask_path'> & Partial<Pick<CurrentItem,'gtin'|'not_eaten_grams'|'not_eaten_calories'|'count_text'|'not_eaten_count_text'>> & {supersedes?:string|null;nutrition:NutritionLike & {micronutrients:StoredNutrient[];source_ref:string|null}};
 let rows:RebuiltRow[]=items.map(item=>({...item,nutrition:{...item}}));
 const install=(next:RebuiltRow[])=>{rows=next;items=next.map(row=>({...row,...row.nutrition,id:typeof row.supersedes==='string'?row.supersedes:crypto.randomUUID(),source:'model' as const,name:row.name,portion_text:row.portion_text??null,portion_grams:row.portion_grams??null,box:row.box??null,mask_path:row.mask_path??null,micronutrients:row.nutrition.micronutrients??[],source_ref:row.nutrition.source_ref??null}));};
 for(const [index,comment] of comments.entries()){
  const result=await replayCorrection(admin,postId,items,[comment],comments.slice(0,index),false,true);
  if(result.result.needs_input)throw Error('The remaining correction needs clarification before the meal can be rebuilt.');
  install(result.rows as unknown as RebuiltRow[]);
 }
 // A rejected newer photo has no applied receipt and must never replace the
 // last accepted snapshot during an unrelated food/correction rebuild.
 const {data:receipts,error:receiptError,status:receiptStatus}=photos.length
  ?await admin.from('jobs').select('id,payload').eq('post_id',postId).eq('kind','remainder').contains('payload',{remainder_applied:true})
  :{data:[],error:null,status:200};
 if(receiptError)throw ioError('Accepted leftovers receipts could not be read.',receiptError,receiptStatus);
 const accepted=retainedLeftoversReceipt(photos,receipts??[]);
 if(accepted)await releaseLoadedPhotos();
 for(const photo of photos.filter(photo=>photo.id===accepted?.photoId)){
  if(!isOwnedPhotoPath(photo.storage_path,ownerId,postId))throw Error('Leftovers photo does not belong to this meal.');
  install(await replayRemainder(admin,photo.storage_path,items,postId) as unknown as RebuiltRow[]);
 }
 return {rows,items};
}
