import {remainderRule} from '@/lib/pipeline/remainder-rule';
import {servedRemainderItems} from '@/lib/pipeline/served-remainder';
import {requireStoredNutrition,rescaleStoredNutrition,toNumber,NUTRIENT_KEYS,type CurrentItem,type NutritionRow} from '@/lib/nutrition/totals';
import type {SupabaseClient} from '@supabase/supabase-js';

type SnapshotRow={old_id:string;name:string;leftovers_snapshot:true;not_eaten_grams:number;notEatenQuantity?:{count:number|null;total:number|null;unit:string|null};nutrition:{source_ref?:string|null}};
export type AcceptedLeftovers={id:string;photoId:string;rows:SnapshotRow[]};
// Position is the person's photo order. Rejected photos have no applied receipt
// and cannot replace the last accepted snapshot or trigger another model call.
type Receipt={id:string;payload:Record<string,unknown>};
export function retainedLeftoversReceipt(photos:{id:string}[],receipts:Receipt[]){
 for(const photo of [...photos].reverse()){
  const receipt=receipts.find(job=>job.payload.remainder_photo_id===photo.id&&job.payload.remainder_applied===true&&job.payload.leftovers_removal!==true);
  if(receipt)return {photoId:photo.id,receipt};
 }
 return null;
}
export function retainedLeftoversTarget(photos:{id:string}[],receipts:Receipt[]):AcceptedLeftovers|null{
 const selected=retainedLeftoversReceipt(photos,receipts);if(!selected)return null;
 const rows=selected.receipt.payload.leftover_items;
 if(!Array.isArray(rows)||rows.some(row=>!row||row.leftovers_snapshot!==true||typeof row.old_id!=='string'||typeof row.name!=='string'||!Number.isFinite(row.not_eaten_grams)||!row.nutrition))throw Error('The accepted leftovers snapshot is unavailable.');
 return {id:selected.receipt.id,photoId:selected.photoId,rows:rows as SnapshotRow[]};
}

// Use retained meal density and accepted quantities only. The caller supplies
// lineage read under its revision fence; persistence rechecks the current IDs.
export async function retainedLeftoversRows(admin:SupabaseClient,postId:string,current:CurrentItem[],target:AcceptedLeftovers|null,lineage:Map<string,Set<string>>){
 const served=await servedRemainderItems(admin,postId,current);
 const used=new Set<string>();
 const rows=served.map(item=>{
  const ancestors=lineage.get(item.id)??new Set([item.id]);
  const matches=target?.rows.filter(row=>ancestors.has(row.old_id))??[];
  if(matches.length>1)throw Error('The accepted leftovers identity is ambiguous.');
  const accepted=matches[0];
  if(accepted&&(accepted.name!==item.name||(accepted.nutrition.source_ref??null)!==(item.source_ref??null)))throw Error('The meal changed since this leftovers photo.');
  if(accepted)used.add(accepted.old_id);
  const rule=remainderRule(toNumber(item.portion_grams),{index:0,remaining_grams:accepted?.not_eaten_grams??0,total_count:accepted?.notEatenQuantity?.total??null,remaining_count:accepted?.notEatenQuantity?.count??null,unit:accepted?.notEatenQuantity?.unit??null});
  const stored=requireStoredNutrition({...item,post_item_id:item.id} as NutritionRow);
  const nutrition=rescaleStoredNutrition(stored,item.portion_grams,rule.consumedGrams);
  if(rule.consumedGrams===0){for(const key of NUTRIENT_KEYS)nutrition[key]=stored[key]==null?null:0;nutrition.micronutrients=stored.micronutrients.map(entry=>({...entry,value:entry.value==null?null:0,basis:'portion'}));}
  const omitted=rule.notEatenGrams===0?0:item.calories==null?null:toNumber(item.calories)*rule.notEatenGrams/toNumber(item.portion_grams);
  return {leftovers_snapshot:true,old_id:item.id,name:item.name,portion_grams:rule.consumedGrams,portion_text:rule.consumedText,not_eaten_grams:rule.notEatenGrams,not_eaten_calories:omitted,count_text:rule.countText,not_eaten_count_text:rule.notEatenCountText,consumedQuantity:rule.consumedQuantity,notEatenQuantity:rule.notEatenQuantity,nutrition};
 });
 if(target&&used.size!==target.rows.length)throw Error('The meal changed since this leftovers photo.');
 return rows;
}
