import {createHash} from 'node:crypto';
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
import type {JobRow} from '@/lib/queue/claim';
import {traceContext} from '@/lib/trace/context';
import {NUTRITION_PERSIST_MS} from '@/lib/worker/budget';
export type RemovalBaseRow=Pick<CurrentItem,'name'|'portion_text'|'portion_grams'|'box'|'mask_path'> & {nutrition:NutritionLike & {micronutrients:StoredNutrient[];source_ref:string|null;food_category?:string|null;resolution?:NutritionResolution|null;name_ja?:string|null;record_description?:string|null;record_data_type?:string|null}};
export type RemovalAnalysisBase={food_photo_ids:string[];rows:RemovalBaseRow[];photo_answer_ids?:string[];identification?:{model:string|null;host:string|null;openFailed:boolean;isLabel:boolean}};
type FoodBatchJob=Pick<JobRow,'id'|'started_at'|'payload'>;
type FoodBatchCheckpoint={scope:string;next:number;maxBatchMs:number;base:RemovalAnalysisBase};
type FoodBatchResult={base:RemovalAnalysisBase;question:null}|{base:null;question:NeedsInput;questionPhotoIds:string[];questionBase:RemovalAnalysisBase};
type MealComments=Parameters<typeof import('./jobs/correct').replayCorrection>[3];

function rowsFromBatch(rows:Awaited<ReturnType<typeof import('./jobs/correct').replayCorrection>>['rows']):RemovalBaseRow[]{
 return rows.map(row=>{
  const {post_item_id:_internalId,...nutrition}=requireStoredNutrition({
   ...row.nutrition,post_item_id:'',micronutrients:row.nutrition.micronutrients as StoredNutrient[],
  });
  return {name:row.name,portion_text:row.portion_text,portion_grams:row.portion_grams,
   box:row.box,mask_path:row.mask_path,nutrition};
 });
}

function batchScope(inputs:unknown[]):string {
 return createHash('sha256').update(JSON.stringify(inputs)).digest('hex');
}

function savedFoodBatch(job:FoodBatchJob,scope:string,seedIds:string[],extraIds:string[]):FoodBatchCheckpoint|null {
 const saved=job.payload.food_photo_checkpoint as FoodBatchCheckpoint|undefined;
 if(!saved||saved.scope!==scope)return null;
 if(!Number.isInteger(saved.next)||saved.next<0||saved.next>extraIds.length||
    (saved.next!==extraIds.length&&saved.next%MAX_ANALYSIS_PHOTOS!==0)||
    !Number.isFinite(saved.maxBatchMs)||saved.maxBatchMs<0||
    !readRemovalAnalysisBase(saved.base,[...seedIds,...extraIds.slice(0,saved.next)])){
  throw Error('Stored photo batch checkpoint is invalid.');
 }
 return saved;
}

async function saveFoodBatch(admin:SupabaseClient,job:FoodBatchJob,checkpoint:FoodBatchCheckpoint):Promise<void>{
 const {data,error,status}=await admin.rpc('save_food_photo_checkpoint',{
  p_job_id:job.id,p_started_at:job.started_at,p_checkpoint:checkpoint,
 });
 if(error)throw ioError('Photo batch checkpoint could not be saved.',error,status);
 if(data!==true)throw ioError('Photo batch job no longer owns this meal.',{code:'PT409'},409);
}
export function readRemovalAnalysisBase(value:unknown,foodIds:string[]):RemovalAnalysisBase|null{
 if(value==null)return null;
 const base=value as Partial<RemovalAnalysisBase>;
 if(!Array.isArray(base.food_photo_ids)||!Array.isArray(base.rows)||base.food_photo_ids.some(id=>typeof id!=='string')||base.rows.some(row=>!row||typeof row.name!=='string'||!row.nutrition||!Array.isArray(row.nutrition.micronutrients)))throw Error('Stored food analysis base is invalid.');
 if(base.photo_answer_ids!==undefined&&(!Array.isArray(base.photo_answer_ids)||base.photo_answer_ids.some(id=>typeof id!=='string'))){
  throw Error('Stored photo answer history is invalid.');
 }
 if(JSON.stringify([...base.food_photo_ids].sort())!==JSON.stringify([...foodIds].sort()))throw Error('Stored food analysis base photos do not match the meal.');
 return base as RemovalAnalysisBase;
}
export async function freshRemovalAnalysisBase(admin:SupabaseClient,postId:string,job:FoodBatchJob,foodIds:string[]):Promise<RemovalAnalysisBase>{
 if(!foodIds.length)throw Error('Food photo removal left no food photo.');
 const budget=nutritionResolutionBudget();
 const {data:post,error,status}=await admin.from('posts').select('caption,author_locale').eq('id',postId).abortSignal(budget).single();if(error)throw ioError('Removal context could not be read.',error,status);
 const extraIds:string[]=[];
 if(foodIds.length>MAX_ANALYSIS_PHOTOS){
  const extras=await photosInAttachmentScope(admin.from('post_media').select('id').eq('post_id',postId)
    .eq('kind','photo').eq('not_eaten',false).eq('attachment_analysis_failed',false)).order('position').range(MAX_ANALYSIS_PHOTOS,MEAL_ATTACHMENT_PHOTO_LIMIT-1);
  if(extras.error||extras.data?.length!==foodIds.length-MAX_ANALYSIS_PHOTOS)throw ioError('Remaining food photos changed during rebuild.',extras.error,503);
  extraIds.push(...extras.data.map(row=>row.id));
 }
 const extra=new Set(extraIds);
 const seedIds=foodIds.filter(id=>!extra.has(id));
 const scope=batchScope(['removal',seedIds,extraIds,post.caption,post.author_locale]);
 const saved=extraIds.length?savedFoodBatch(job,scope,seedIds,extraIds):null;
 if(saved)return finishRemovalBatches(admin,postId,job,saved.base,foodIds,extraIds,scope,saved);
 // No prior-meal reuse: these are the remaining photos, not the old meal.
 const named=await analyzePost(admin,postId,'',job.id,job.id);
 if(named.needsInput)throw Error('The remaining food photos need clarification before the meal can be rebuilt.');
 const candidates=[...named.regions.flatMap(region=>region.item?[{...region.item,box:region.box,mask_path:region.maskPath}]:[]),...named.captionOnly.map(item=>({...item,box:null,mask_path:null}))];
 const nutritionBudget=nutritionResolutionBudget();
 const matchFood=createMealReferenceMatcher(admin);
 const rows=await resolveNutritionItems(candidates,nutritionBudget,async(item,_index,signal)=>{
  let nutrition:RemovalBaseRow['nutrition'],grams=item.portionGrams;
  if(named.labelNutrition)nutrition=named.labelNutrition as unknown as RemovalBaseRow['nutrition'];
  else{const fresh=await resolveFreshNutrition(admin,item,{caption:post.caption??'',names:candidates.map(row=>row.name),items:candidates},signal,null,matchFood,post.author_locale);nutrition=fresh.nutrition;grams=fresh.grams;}
  return {name:item.name,portion_text:item.portionText,portion_grams:grams,box:item.box,mask_path:item.mask_path,nutrition};
 });
 const firstBase={food_photo_ids:[...seedIds].sort(),rows,identification:{model:named.labelNutrition?null:named.identification?.model??null,host:named.labelNutrition?null:named.identification?.host??null,openFailed:!named.labelNutrition&&Boolean(named.identification?.openFailed),isLabel:Boolean(named.labelNutrition)}};
 if(!extraIds.length)return firstBase;
 const first={scope,next:0,maxBatchMs:0,base:firstBase};
 await saveFoodBatch(admin,job,first);
 return finishRemovalBatches(admin,postId,job,firstBase,foodIds,extraIds,scope,first);
}

async function finishRemovalBatches(admin:SupabaseClient,postId:string,job:FoodBatchJob,base:RemovalAnalysisBase,
 foodIds:string[],extraIds:string[],scope:string,saved:FoodBatchCheckpoint):Promise<RemovalAnalysisBase>{
 const appended=await appendRemovalBasePhotos(admin,postId,base,foodIds,extraIds,job,scope,saved);
 if(appended.question)throw Error('The remaining food photos need clarification before the meal can be rebuilt.');
 return appended.base;
}

export async function appendRemovalBasePhotos(
 admin:SupabaseClient,postId:string,base:RemovalAnalysisBase,foodIds:string[],extraIds:string[],job:FoodBatchJob,
 scope=batchScope(['addition',base,foodIds,extraIds]),saved=savedFoodBatch(job,scope,base.food_photo_ids,extraIds),
):Promise<FoodBatchResult>{
 const {replayCorrection}=await import('./jobs/correct');
 let current=saved?.base??base,maxBatchMs=saved?.maxBatchMs??0;
 let completedThisRun=false;
 for(let offset=saved?.next??0;offset<extraIds.length;offset+=MAX_ANALYSIS_PHOTOS){
  const deadline=traceContext.getStore()?.deadlineAt;
  const requiredMs=NUTRITION_PERSIST_MS+(completedThisRun?maxBatchMs:0);
  if(deadline!==undefined&&deadline-Date.now()<=requiredMs){
   throw ioError('Photo analysis will continue from its saved batch.',undefined,503);
  }
  await releaseLoadedPhotos();
  const started=Date.now();
  const batch=extraIds.slice(offset,offset+MAX_ANALYSIS_PHOTOS);
  const replayed=await replayCorrection(admin,postId,removalBaseItems(current),[],[],true,true,undefined,batch);
  if(replayed.result.needs_input){
   await releaseLoadedPhotos();
   return {base:null,question:replayed.result.needs_input,questionPhotoIds:batch,questionBase:current};
  }
  current={...current,rows:rowsFromBatch(replayed.rows),food_photo_ids:[...current.food_photo_ids,...batch].sort()};
  maxBatchMs=Math.max(maxBatchMs,Date.now()-started);
  await saveFoodBatch(admin,job,{scope,next:offset+batch.length,maxBatchMs,base:current});
  completedThisRun=true;
  await releaseLoadedPhotos();
 }
 return {base:{...current,food_photo_ids:[...foodIds].sort()},question:null};
}

export async function answerRemovalBaseQuestion(admin:SupabaseClient,postId:string,job:FoodBatchJob,question:{
 base:RemovalAnalysisBase; foodIds:string[]; questionPhotoIds:string[]; pending:MealComments; history:MealComments; priorAnswers:string[];
}):Promise<FoodBatchResult>{
 const {base,foodIds,questionPhotoIds,pending,history,priorAnswers}=question;
 const seedIds=[...new Set([...base.food_photo_ids,...questionPhotoIds])].sort();
 const covered=new Set(seedIds);
 if(seedIds.some(id=>!foodIds.includes(id)))throw ioError('Photo question inputs changed.',undefined,503);
 const remaining=foodIds.filter(id=>!covered.has(id));
 const answerIds=[...new Set([...(base.photo_answer_ids??[]),...priorAnswers,...pending.map(row=>row.id)])];
 const scope=batchScope(['photo answer',base,questionPhotoIds,foodIds,answerIds]);
 const saved=savedFoodBatch(job,scope,seedIds,remaining);
 if(saved)return appendRemovalBasePhotos(admin,postId,saved.base,foodIds,remaining,job,scope,saved);
 const {replayCorrection}=await import('./jobs/correct');
 const result=await replayCorrection(admin,postId,removalBaseItems(base),pending,history,true,true,undefined,questionPhotoIds);
 if(result.result.needs_input){
  return{base:null,question:result.result.needs_input,questionPhotoIds,questionBase:base};
 }
 const answered={...base,food_photo_ids:seedIds,rows:rowsFromBatch(result.rows),photo_answer_ids:answerIds};
 const checkpoint={scope,next:0,maxBatchMs:0,base:answered};
 await saveFoodBatch(admin,job,checkpoint);
 await releaseLoadedPhotos();
 return appendRemovalBasePhotos(admin,postId,answered,foodIds,remaining,job,scope,checkpoint);
}

export function removalBaseItems(base:RemovalAnalysisBase):CurrentItem[]{
 return base.rows.map(row=>({...row,...row.nutrition,id:crypto.randomUUID(),source:'model' as const,not_eaten_grams:null,not_eaten_calories:null,not_eaten_count_text:null}));
}
