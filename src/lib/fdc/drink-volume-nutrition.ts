import {ApiError} from '@/lib/worker/errors';
import {workerDeadlineSignal} from '@/lib/worker/budget';
import {isDrinkItem} from '@/lib/intake/drinks-from-items';
import {photoDrinkVolume} from '@/lib/intake/drink-volume';
import {TEA_REFERENCES} from '@/lib/intake/tea-references';
import type {SupabaseClient} from '@supabase/supabase-js';
import {getFoodById,type FdcFood} from './client';
import {nutritionBasis,scaleNutrition} from './nutrients';
import type {UnavailableReason} from './unavailable';
import {gramsFromDeclaredPortion} from '@/lib/nutrition/units';
export function matchedDrinkVolume(name:string,portionText:string|null|undefined,foodCategory?:string|null):number|null{
 return isDrinkItem({name,food_category:foodCategory})?photoDrinkVolume(portionText):null;
}
// The #1508 parser and full-record reader are the only ml -> g path. A search
// result or estimate alone never supplies an implicit beverage density.
export async function resolveDrinkVolumeNutrition(admin:SupabaseClient,food:FdcFood|null,ml:number,unavailable:UnavailableReason|null=null,signal?:AbortSignal){
 if(!food)return {grams:null,scaled:scaleNutrition(null,null,unavailable)};
 const tea=Object.values(TEA_REFERENCES).find(r=>r.fdcId===food.fdcId&&r.description===food.description);
 if(tea){const grams=ml*tea.gramsPerMl;return {grams,scaled:scaleNutrition(food,grams)}}
 if(nutritionBasis(food)==='ml')return {grams:null,scaled:scaleNutrition(food,ml,null,'ml')};
 if(food.approximation?.kind==='estimate'||food.fdcId<=0)return {grams:null,scaled:scaleNutrition(food,null)};
 let detail: FdcFood;
 try{detail=food.declaredPortions!==undefined?food:await getFoodById(admin,food.fdcId,signal,{requireDeclaredPortions:true});}
 catch(error){
  signal?.throwIfAborted();
  // Only the selected detail endpoint's actual missing response means no pair.
  // Cache I/O, malformed data, transient failures and cancellation still fail.
  if(error instanceof ApiError&&error.status===404)return {grams:null,scaled:scaleNutrition(food,null)};
  throw error;
 }
 const quantity=detail.description===food.description?gramsFromDeclaredPortion(ml,'ml',detail.declaredPortions??[]):null;
 if(!quantity)return {grams:null,scaled:scaleNutrition(food,null)};
 return {grams:quantity.grams,scaled:scaleNutrition({...detail,...(food.approximation?{approximation:food.approximation}:{})},quantity.grams)};
}

// Resolve a fresh matched drink quantity as one contract. A grams-only drink
// keeps its measured mass and gets fluid only from this record's declared pair.
export async function resolveMatchedDrinkNutrition(admin:SupabaseClient,food:FdcFood|null,name:string,portionText:string|null|undefined,grams:number|null,unavailable:UnavailableReason|null=null,signal?:AbortSignal,retainedCategory?:string|null){
 const deadline=workerDeadlineSignal(signal);deadline?.throwIfAborted();
 if(!isDrinkItem({name,food_category:food?.foodCategory??unavailable?.foodCategory??retainedCategory}))return null;
 const ml=photoDrinkVolume(portionText);
 if(ml!==null)return {...await resolveDrinkVolumeNutrition(admin,food,ml,unavailable,deadline),portionText:portionText??null};
 if(!food||grams===null||!Number.isFinite(grams)||grams<=0||food.approximation?.kind==='estimate'||food.fdcId<=0)return null;
 const tea=Object.values(TEA_REFERENCES).find(r=>r.fdcId===food.fdcId&&r.description===food.description);
 let detail=food;
 if(!tea&&food.declaredPortions===undefined){
  try{detail=await getFoodById(admin,food.fdcId,deadline,{requireDeclaredPortions:true});}
  catch(error){deadline?.throwIfAborted();if(error instanceof Error&&error.name==='AbortError')throw error;return null;}
 }
 deadline?.throwIfAborted();
 const pair=detail.description===food.description?gramsFromDeclaredPortion(1,'ml',detail.declaredPortions??[]):null;
 const gramsPerMl=tea?.gramsPerMl??pair?.grams;
 if(!gramsPerMl)return null;
 const fluid=grams/gramsPerMl;
 const matched={...detail,...(food.approximation?{approximation:food.approximation}:{})};
 const scaled=nutritionBasis(matched)==='ml'?scaleNutrition(matched,fluid,null,'ml'):scaleNutrition(matched,grams);
 return {grams,portionText:`${portionText?.trim()||grams+' g'} (${fluid} ml)`,scaled};
}
