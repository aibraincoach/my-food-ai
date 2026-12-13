import type {SupabaseClient} from '@supabase/supabase-js';
import {abortSignals} from '@/lib/cancellation';
import {ioError} from '@/lib/worker/errors';
import {servedQuantity} from '@/lib/pipeline/remainder-rule';
import {requireStoredNutrition,rescaleStoredNutrition,toNumber,NUTRIENT_KEYS,type CurrentItem,type NutritionRow} from '@/lib/nutrition/totals';

// A leftovers photo describes the remainder of the served meal, rather than an
// additional deduction from an earlier photo's consumed amount.
export async function servedRemainderItems(admin:SupabaseClient,postId:string,items:CurrentItem[]):Promise<CurrentItem[]>{
 const signal=abortSignals.timeout(8000);
 return Promise.all(items.map(async item=>{
  if(item.portion_grams==null)throw Error('The served meal quantity is unavailable.');
  const eaten=toNumber(item.portion_grams),served=servedQuantity(eaten,item.not_eaten_grams??0);
  if(!Number.isFinite(served)||served<0)throw Error('The served meal quantity is invalid.');
  let basis=item;
  // Zero consumed amounts contain no recoverable density. Read the retained
  // same-food revision, never a new reference lookup or model estimate.
  const seen=new Set([item.id]);let prior=item.supersedes;
  while(served>0&&toNumber(basis.portion_grams)<=0){
   if(!prior||seen.has(prior))throw Error('The served meal nutrition is unavailable.');
   seen.add(prior);
   const {data,error,status}=await admin.from('post_items').select('id,name,portion_grams,supersedes,item_nutrition(*)').eq('post_id',postId).eq('id',prior).abortSignal(signal).maybeSingle();
   if(error)throw ioError('The served meal revision could not be read.',error,status);
   const nutrition=Array.isArray(data?.item_nutrition)?data.item_nutrition[0]:data?.item_nutrition;
   if(!data||data.name!==item.name||!nutrition||nutrition.source_ref!==item.source_ref)throw Error('The served meal nutrition changed.');
   // An ancestor supplies density only. Current selection metadata, including
   // an explicitly cleared hidden retrieval key, belongs to this revision.
   basis={...item,...Object.fromEntries(NUTRIENT_KEYS.map(key=>[key,nutrition[key]])),micronutrients:nutrition.micronutrients,portion_grams:data.portion_grams};prior=data.supersedes;
  }
  const stored=requireStoredNutrition({...basis,post_item_id:item.id} as NutritionRow);
  const nutrition=served===eaten?stored:rescaleStoredNutrition(stored,basis.portion_grams,served);
  return {...item,...nutrition,id:item.id,portion_grams:served,portion_text:`${served} g`,not_eaten_grams:null,not_eaten_calories:null,not_eaten_count_text:null};
 }));
}
