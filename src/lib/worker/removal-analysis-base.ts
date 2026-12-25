import {createMealReferenceMatcher} from '@/lib/mext/meal-match';
import {resolveFreshNutrition} from '@/lib/nutrition/fresh-match';
import type {NutritionResolution} from '@/lib/nutrition/resolution';
import type {SupabaseClient} from '@supabase/supabase-js';
import type {CurrentItem,NutritionLike,StoredNutrient} from '@/lib/nutrition/totals';
import {analyzePost} from '@/lib/pipeline/analyze';
import {nutritionResolutionBudget} from '@/lib/fdc/match';
import {resolveNutritionItems} from '@/lib/fdc/resolve-items';
import {ioError} from '@/lib/worker/errors';
export type RemovalBaseRow=Pick<CurrentItem,'name'|'portion_text'|'portion_grams'|'box'|'mask_path'> & {nutrition:NutritionLike & {micronutrients:StoredNutrient[];source_ref:string|null;food_category?:string|null;resolution?:NutritionResolution|null;name_ja?:string|null;record_description?:string|null;record_data_type?:string|null}};
export type RemovalAnalysisBase={food_photo_ids:string[];rows:RemovalBaseRow[];identification?:{model:string|null;host:string|null;openFailed:boolean;isLabel:boolean}};
export function readRemovalAnalysisBase(value:unknown,foodIds:string[]):RemovalAnalysisBase|null{
 if(value==null)return null;
 const base=value as Partial<RemovalAnalysisBase>;
 if(!Array.isArray(base.food_photo_ids)||!Array.isArray(base.rows)||base.food_photo_ids.some(id=>typeof id!=='string')||base.rows.some(row=>!row||typeof row.name!=='string'||!row.nutrition||!Array.isArray(row.nutrition.micronutrients)))throw Error('Stored food analysis base is invalid.');
 if(JSON.stringify([...base.food_photo_ids].sort())!==JSON.stringify([...foodIds].sort()))throw Error('Stored food analysis base photos do not match the meal.');
 return base as RemovalAnalysisBase;
}
export async function freshRemovalAnalysisBase(admin:SupabaseClient,postId:string,jobId:string,foodIds:string[]):Promise<RemovalAnalysisBase>{
 if(!foodIds.length)throw Error('Food photo removal left no food photo.');
 // No prior-meal reuse: these are the remaining photos, not the old meal.
 const named=await analyzePost(admin,postId,'',jobId,jobId);
 const candidates=[...named.regions.flatMap(region=>region.item?[{...region.item,box:region.box,mask_path:region.maskPath}]:[]),...named.captionOnly.map(item=>({...item,box:null,mask_path:null}))];
 // A question beside foods that were named, such as a bottle's size, doesn't stop a new meal. It must not fail this one.
 if(named.needsInput&&!candidates.length)throw Error('The remaining food photos need clarification before the meal can be rebuilt.');
 const budget=nutritionResolutionBudget();
 const {data:post,error,status}=await admin.from('posts').select('caption,author_locale').eq('id',postId).abortSignal(budget).single();if(error)throw ioError('Removal context could not be read.',error,status);
 const matchFood=createMealReferenceMatcher(admin);
 const rows=await resolveNutritionItems(candidates,budget,async(item,_index,signal)=>{
  let nutrition:RemovalBaseRow['nutrition'],grams=item.portionGrams;
  if(named.labelNutrition)nutrition=named.labelNutrition as unknown as RemovalBaseRow['nutrition'];
  else{const fresh=await resolveFreshNutrition(admin,item,{caption:post.caption??'',names:candidates.map(row=>row.name),items:candidates},signal,null,matchFood,post.author_locale);nutrition=fresh.nutrition;grams=fresh.grams;}
  return {name:item.name,portion_text:item.portionText,portion_grams:grams,box:item.box,mask_path:item.mask_path,nutrition};
 });
 return {food_photo_ids:[...foodIds].sort(),rows,identification:{model:named.labelNutrition?null:named.identification?.model??null,host:named.labelNutrition?null:named.identification?.host??null,openFailed:!named.labelNutrition&&Boolean(named.identification?.openFailed),isLabel:Boolean(named.labelNutrition)}};
}

export function removalBaseItems(base:RemovalAnalysisBase):CurrentItem[]{
 return base.rows.map(row=>({...row,...row.nutrition,id:crypto.randomUUID(),source:'model' as const,not_eaten_grams:null,not_eaten_calories:null,not_eaten_count_text:null}));
}
