import {readResolution} from './resolution';
import {readMextFood} from '../mext/client';
import {mextFoodNumber} from '../mext/record';
import {matchMext} from '../mext/match';
import {scaleMextNutrition} from '../mext/nutrients';
import {foodApproximation} from "@/lib/fdc/approximation-metadata";
import {traceNutritionReuse} from "@/lib/fdc/match";
import type {SupabaseClient} from '@supabase/supabase-js';
import {getFoodById} from '@/lib/fdc/client';
import {scaleNutrition, type ScaledNutrition} from '@/lib/fdc/nutrients';
import {ioError} from '@/lib/worker/errors';
import {rescaleStoredAmounts,rescaleStoredNutrition, toNumber, type Numeric, type NutritionRow} from './totals';

// One quantity-basis dispatch for ordinary edits and in-memory correction replay.
export function rescalePortionNutrition(row:NutritionRow,oldGrams:Numeric,newGrams:Numeric,oldText?:string|null,newText?:string|null):NutritionRow{
 if(newGrams==null||readResolution(row.resolution)?.wine){
  const volume=(text:unknown)=>typeof text==='string'&&/^[0-9]+([.][0-9]+)? ml$/.test(text)?Number(text.split(' ')[0]):null;
  const oldMl=volume(oldText),newMl=volume(newText);
  if(oldMl!==null&&newMl!==null)return rescaleStoredAmounts(row,oldMl,newMl);
 }
 return rescaleStoredNutrition(row,oldGrams,newGrams);
}

export function storedNutrition(n: ScaledNutrition, id: string): NutritionRow {
 return {post_item_id:id, calories:n.calories,protein_g:n.proteinG,carbs_g:n.carbsG,fat_g:n.fatG,
  fibre_g:n.fibreG,sugar_g:n.sugarG,sodium_mg:n.sodiumMg,micronutrients:n.micronutrients as NutritionRow['micronutrients'],source_ref:n.sourceRef,food_category:n.foodCategory ?? null};
}

// Follow pending revisions until the last resolved identity, stopping at a name
// change. A coalesced recompute may never populate intermediate revisions.
export async function resolvePortionNutrition(admin: SupabaseClient, postId: string, priorId: string | null,
 name: string, grams: Numeric, portionText?: string | null, signal?:AbortSignal): Promise<NutritionRow | null> {
 const seen=new Set<string>();
 while(priorId){
  if(seen.has(priorId))throw new Error('Invalid item revision chain.');seen.add(priorId);
  const priorQuery=admin.from('post_items').select('id,name,portion_grams,portion_text,supersedes').eq('id',priorId).eq('post_id',postId);
  if(signal)priorQuery.abortSignal(signal);
  const {data:prior,error,status}=await priorQuery.maybeSingle();
  if(error)throw ioError('Prior item could not be read.',error,status);
  if(!prior||prior.name!==name)return null;
  const nutritionQuery=admin.from('item_nutrition').select('post_item_id,calories,protein_g,carbs_g,fat_g,fibre_g,sugar_g,sodium_mg,micronutrients,source_ref,food_category,resolution').eq('post_item_id',priorId);
  if(signal)nutritionQuery.abortSignal(signal);
  const {data:row,error:nutritionError,status:nutritionStatus}=await nutritionQuery.maybeSingle();
  if(nutritionError)throw ioError('Prior nutrition could not be read.',nutritionError,nutritionStatus);
  if(row){
   const nutrition=row as NutritionRow;
   await traceNutritionReuse(name,nutrition,"retained",priorId);
   if(mextFoodNumber(nutrition.source_ref)!==null){
    const reference=await readMextFood(admin,nutrition.source_ref!,signal);
    const matched=await matchMext(name,'',{kind:'localized',locale:'ja',displayName:reference.nameJa},{search:async()=>[reference],choose:async()=>({foodNumber:reference.foodNumber,closest:foodApproximation(nutrition)?.kind==='closest',reason:'Stored reference retained for portion edit.'})});
    if(!matched.food)throw new Error('Stored MEXT reference is incompatible.');
    return {...storedNutrition(scaleMextNutrition(matched.food,grams==null?null:toNumber(grams)),priorId),resolution:nutrition.resolution??null};
   }
   const hasAmounts=[nutrition.calories,nutrition.protein_g,nutrition.carbs_g,nutrition.fat_g,...(Array.isArray(nutrition.micronutrients)?nutrition.micronutrients:[]).map(n=>n.value)].some(n=>n!=null);
   if(prior.portion_grams==null&&grams==null)return rescalePortionNutrition(nutrition,prior.portion_grams,grams,prior.portion_text,portionText);
   if(nutrition.source_ref && Number.isSafeInteger(Number(nutrition.source_ref)) && Number(nutrition.source_ref)>0 && (toNumber(prior.portion_grams)<=0 || !hasAmounts)) {
    const id=Number(nutrition.source_ref);
    const food=await getFoodById(admin,id,signal);
    const approximation=foodApproximation(nutrition);
    return {...storedNutrition(scaleNutrition(approximation&&food?{...food,approximation}:food,grams==null?null:toNumber(grams)),priorId),resolution:nutrition.resolution??null};
   }
   return rescalePortionNutrition(nutrition,prior.portion_grams,grams,prior.portion_text,portionText);
  }
  priorId=prior.supersedes;
 }
 return null;
}
