import {retainedLeftoversReceipt} from '@/lib/pipeline/retained-leftovers';
import {ioError} from '@/lib/worker/io-error';
import type {SupabaseClient} from '@supabase/supabase-js';
import type {CurrentItem,NutritionLike,StoredNutrient} from '@/lib/nutrition/totals';
import type {readWorkerComments} from '@/lib/posts/worker-comments';
import type {HandEdits} from './hand-edits';

export async function replayFoodBase(admin:SupabaseClient,postId:string,initial:CurrentItem[],comments:Awaited<ReturnType<typeof readWorkerComments>>,photos:{id:string;storage_path:string}[],ownerId:string,edits?:HandEdits){
 const {replayCorrection}=await import('./jobs/correct');
 const {replayRemainder}=await import('./jobs/remainder');
 let items=initial;
 const {isOwnedPhotoPath}=await import('@/lib/media/paths');
 type RebuiltRow=Pick<CurrentItem,'name'|'portion_text'|'portion_grams'|'box'|'mask_path'> & Partial<Pick<CurrentItem,'gtin'|'not_eaten_grams'|'not_eaten_calories'|'count_text'|'not_eaten_count_text'>> & {supersedes?:string|null;old_id?:string;nutrition:NutritionLike & {micronutrients:StoredNutrient[];source_ref:string|null}};
 let rows:RebuiltRow[]=items.map(item=>({...item,nutrition:{...item}}));
 const install=(next:RebuiltRow[])=>{rows=next;items=next.map(row=>({...row,...row.nutrition,id:row.supersedes??row.old_id??crypto.randomUUID(),source:'model' as const,name:row.name,portion_text:row.portion_text??null,portion_grams:row.portion_grams??null,box:row.box??null,mask_path:row.mask_path??null,not_eaten_grams:row.not_eaten_grams??null,not_eaten_calories:row.not_eaten_calories??null,not_eaten_count_text:row.not_eaten_count_text??null,micronutrients:row.nutrition.micronutrients??[],source_ref:row.nutrition.source_ref??null}));};
 const hand=edits?.steps.length?await import('./hand-edits'):null;
 const applyEdit=hand?hand.handEditReplay(edits!,initial):null;
 const edit=(step:HandEdits['steps'][number])=>{items=applyEdit!(step,items);rows=items.map(item=>({...item,supersedes:item.id,nutrition:{...item}}));};
 // Changes typed on a meal whose leftovers were already taken off are amounts eaten: they follow the leftovers photo.
 const later=photos.length?(edits?.steps??[]).filter(step=>step.leftovers):[];
 const before=(edits?.steps??[]).filter(step=>!later.includes(step));
 if(later.length&&comments.some(comment=>Date.parse(comment.created_at)>Date.parse(later[0].at)))throw new hand!.HandEditStop('a correction follows a change to a meal with leftovers');
 for(const [index,comment] of comments.entries()){
  while(before.length&&Date.parse(before[0].at)<Date.parse(comment.created_at))edit(before.shift()!);
  const result=await replayCorrection(admin,postId,items,[comment],comments.slice(0,index),false,true);
  if(result.result.needs_input)throw Error('The remaining correction needs clarification before the meal can be rebuilt.');
  install(result.rows as unknown as RebuiltRow[]);
 }
 for(const step of before)edit(step);
 // A rejected newer photo has no applied receipt and must never replace the
 // last accepted snapshot during an unrelated food/correction rebuild.
 const {data:receipts,error:receiptError,status:receiptStatus}=photos.length
  ?await admin.from('jobs').select('id,payload,created_at,finished_at').eq('post_id',postId).eq('kind','remainder').contains('payload',{remainder_applied:true})
  :{data:[],error:null,status:200};
 if(receiptError)throw ioError('Accepted leftovers receipts could not be read.',receiptError,receiptStatus);
 const accepted=retainedLeftoversReceipt(photos,receipts??[]);
 // A second leftovers photo that came after such a change was read against the changed amounts; replaying it first would lose it.
 const read=(receipts??[]).find(job=>job.id===accepted?.receipt.id);
 if(later.length&&read&&Date.parse(read.finished_at??read.created_at)>Date.parse(later[0].at))throw new hand!.HandEditStop('a leftovers photo follows a change to a meal with leftovers');
 for(const photo of photos.filter(photo=>photo.id===accepted?.photoId)){
  if(!isOwnedPhotoPath(photo.storage_path,ownerId,postId))throw Error('Leftovers photo does not belong to this meal.');
  install(await replayRemainder(admin,photo.storage_path,items,postId) as unknown as RebuiltRow[]);
 }
 for(const step of later)edit(step);
 return {rows,items};
}
