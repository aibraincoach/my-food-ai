import {createMealReferenceMatcher} from '@/lib/mext/meal-match';
import {resolveFreshNutrition} from '@/lib/nutrition/fresh-match';
import type {NutritionResolution} from '@/lib/nutrition/resolution';
import type {SupabaseClient} from '@supabase/supabase-js';
import {requireStoredNutrition,type CurrentItem,type NutritionLike,type StoredNutrient} from '@/lib/nutrition/totals';
import {photosInAttachmentScope} from '@/lib/pipeline/attachment-photo-scope';
import {releaseLoadedPhotos} from '@/lib/pipeline/photo-loader';
import {analyzePost,MAX_ANALYSIS_PHOTOS} from '@/lib/pipeline/analyze';
import {MEAL_ATTACHMENT_PHOTO_LIMIT} from '@/lib/posts/attachment-limit';
import type {NeedsInput} from '@/lib/pipeline/needs-input';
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
 if(named.needsInput)throw Error('The remaining food photos need clarification before the meal can be rebuilt.');
 const candidates=[...named.regions.flatMap(region=>region.item?[{...region.item,box:region.box,mask_path:region.maskPath}]:[]),...named.captionOnly.map(item=>({...item,box:null,mask_path:null}))];
 const budget=nutritionResolutionBudget();
 const {data:post,error,status}=await admin.from('posts').select('caption,author_locale').eq('id',postId).abortSignal(budget).single();if(error)throw ioError('Removal context could not be read.',error,status);
 const matchFood=createMealReferenceMatcher(admin);
 const rows=await resolveNutritionItems(candidates,budget,async(item,_index,signal)=>{
  let nutrition:RemovalBaseRow['nutrition'],grams=item.portionGrams;
  if(named.labelNutrition)nutrition=named.labelNutrition as unknown as RemovalBaseRow['nutrition'];
  else{const fresh=await resolveFreshNutrition(admin,item,{caption:post.caption??'',names:candidates.map(row=>row.name),items:candidates},signal,null,matchFood,post.author_locale);nutrition=fresh.nutrition;grams=fresh.grams;}
  return {name:item.name,portion_text:item.portionText,portion_grams:grams,box:item.box,mask_path:item.mask_path,nutrition};
 });
 const firstBase={food_photo_ids:[...foodIds].sort(),rows,identification:{model:named.labelNutrition?null:named.identification?.model??null,host:named.labelNutrition?null:named.identification?.host??null,openFailed:!named.labelNutrition&&Boolean(named.identification?.openFailed),isLabel:Boolean(named.labelNutrition)}};
 if(foodIds.length<=MAX_ANALYSIS_PHOTOS)return firstBase;
 const extras=await photosInAttachmentScope(admin.from('post_media').select('id').eq('post_id',postId)
   .eq('kind','photo').eq('not_eaten',false).eq('attachment_analysis_failed',false)).order('position').range(MAX_ANALYSIS_PHOTOS,MEAL_ATTACHMENT_PHOTO_LIMIT-1);
 if(extras.error||extras.data?.length!==foodIds.length-MAX_ANALYSIS_PHOTOS)throw ioError('Remaining food photos changed during rebuild.',extras.error,503);
 const appended=await appendRemovalBasePhotos(admin,postId,firstBase,foodIds,extras.data.map(row=>row.id));
 if(appended.question)throw Error('The remaining food photos need clarification before the meal can be rebuilt.');
 return appended.base;
}

export async function appendRemovalBasePhotos(
 admin:SupabaseClient,postId:string,base:RemovalAnalysisBase,foodIds:string[],extraIds:string[],
):Promise<{base:RemovalAnalysisBase;question:null}|{base:null;question:NeedsInput;questionPhotoIds:string[]}>{
 const {replayCorrection}=await import('./jobs/correct');
 let current=base;
 for(let offset=0;offset<extraIds.length;offset+=MAX_ANALYSIS_PHOTOS){
  await releaseLoadedPhotos();
  const batch=extraIds.slice(offset,offset+MAX_ANALYSIS_PHOTOS);
  const replayed=await replayCorrection(admin,postId,removalBaseItems(current),[],[],true,true,undefined,batch);
  if(replayed.result.needs_input){
   await releaseLoadedPhotos();
   return {base:null,question:replayed.result.needs_input,questionPhotoIds:batch};
  }
  const rows:RemovalBaseRow[]=replayed.rows.map(row=>{
   const {post_item_id:_internalId,...nutrition}=requireStoredNutrition({
    ...row.nutrition,post_item_id:'',micronutrients:row.nutrition.micronutrients as StoredNutrient[],
   });
   return {name:row.name,portion_text:row.portion_text,portion_grams:row.portion_grams,
    box:row.box,mask_path:row.mask_path,nutrition};
  });
  current={...current,rows};
  await releaseLoadedPhotos();
 }
 return {base:{...current,food_photo_ids:[...foodIds].sort()},question:null};
}

export function removalBaseItems(base:RemovalAnalysisBase):CurrentItem[]{
 return base.rows.map(row=>({...row,...row.nutrition,id:crypto.randomUUID(),source:'model' as const,not_eaten_grams:null,not_eaten_calories:null,not_eaten_count_text:null}));
}
