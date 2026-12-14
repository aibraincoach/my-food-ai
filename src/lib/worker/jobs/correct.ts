import {photosInAttachmentScope} from '@/lib/pipeline/attachment-photo-scope';
import {PHOTO_SCREEN_PROMPT} from '@/lib/moderation/photo-safety';
import {photoInputDigest} from '@/lib/moderation/screened-photo';
import {recordScreenedPhotoInputs} from '@/lib/moderation/photo-screen-context';
import {storedRecordMetadata} from '@/lib/fdc/record-metadata';
import {createMealReferenceMatcher} from '@/lib/mext/meal-match';
import {foodSourceContext,readJapaneseName,withJapaneseNames,japaneseRetrievalInstruction} from '@/lib/mext/context';
import {scaleFoodReference} from '@/lib/mext/resolve';
import {answerRemovalBaseQuestion,appendRemovalBasePhotos,readRemovalAnalysisBase,removalBaseItems} from '@/lib/worker/removal-analysis-base';
import {replayFoodBase} from '@/lib/worker/replay-food-base';
import {resolveMatchedDrinkNutrition} from '@/lib/fdc/drink-volume-nutrition';
import {photoDrinkVolume as drinkVolume,retainedDrinkVolume} from '@/lib/intake/drink-volume';
import {itemAppName} from '@/lib/nutrition/app-name';
import {readWineCorrection,exactWineCorrections} from '@/lib/intake/wine-correction';
import {readResolution} from '@/lib/nutrition/resolution';
import { readDrinkCorrection, exactDrinkCorrections } from "@/lib/intake/meal-drink-correction";
import { flushJobTraces } from "@/lib/trace/batch";
import { MAX_ANALYSIS_PHOTOS } from "@/lib/pipeline/analyze";
import { chooseCorrectionPhotos } from "@/lib/worker/correction-photos";
import { loadPhoto, releaseLoadedPhotos } from "@/lib/pipeline/photo-loader";
import {excludeSharedItem,sharedPotKind,sharedPotMarker,sharedNutrition,thinPotPortion} from '@/lib/nutrition/hot-pot';
import {recordCall} from '@/lib/trace/record';
import { approximationLabels } from "@/lib/fdc/approximation-metadata";
import {beforeLeftovers,carryLeftovers,retainedNutrition} from '@/lib/pipeline/leftovers';
import { sendPostPush } from "@/lib/push/send";
import {readNeedsInput,type NeedsInput} from '@/lib/pipeline/needs-input';
import { readWorkerComments } from '@/lib/posts/worker-comments';
import { readCorrectionProgress } from '@/lib/posts/timeline';
import { nutritionUnavailable } from "@/lib/nutrition/available";
import { resolvePortionNutrition, rescalePortionNutrition } from "@/lib/nutrition/portion";
import recompute from "./recompute";
import { loadCorrectionItems, waitForInitialAnalysis } from "@/lib/pipeline/correction-ready";
import { ApiError, ioError } from "@/lib/worker/errors";
import { isOwnedPhotoPath } from "@/lib/media/paths";
import type { JobHandler } from '@/lib/worker/handlers';
import { requireStoredNutrition, rescaleStoredAmounts, type NutritionRow, type StoredNutrient, toNumber } from '@/lib/nutrition/totals';
import { createResponse, MetaApiError } from '@/lib/meta/client';
import { correctPrompt } from '@/lib/prompts/spark/correct';
import { correctionSchema } from '@/lib/prompts/spark/correct-schema';
import { resolveNutritionItems } from "@/lib/fdc/resolve-items";
import { traceNutritionReuse, nutritionResolutionBudget } from '@/lib/fdc/match';
import { sumNutrition } from '@/lib/nutrition/totals';
import {mealSummaryMessage} from '@/lib/posts/comment-message';
import { correctionWindow } from '@/lib/pipeline/correction-state';
import { markReady } from '@/lib/pipeline/persist';
import { boundedHistory } from '@/lib/pipeline/history-budget';

type Correction = {name_ja?:string;name:string;portion_text:string|null;portion_grams:number|null;region_index:number|null;keep:string|null};
function parse(text:string):{items:Correction[];reply:string;needs_input:NeedsInput|null} {
 let result;
 try {result=JSON.parse(text);}catch{throw new MetaApiError(500,'Invalid correction JSON.');}
 if(!result||!Array.isArray(result.items)||result.items.length>100||typeof result.reply!=='string'||!result.reply.trim())throw new MetaApiError(500,'Invalid correction response.');
 for(const i of result.items) {
  if(!i||typeof i.name!=='string'||!i.name.trim()||i.name.length>160||!(i.portion_text===null||typeof i.portion_text==='string')||
   !(i.portion_grams===null||(typeof i.portion_grams==='number'&&Number.isFinite(i.portion_grams)&&i.portion_grams>0&&i.portion_grams<=100000))||
   !(i.region_index===null||Number.isInteger(i.region_index))||!(i.keep===null||typeof i.keep==='string'))throw new MetaApiError(500,'Invalid correction item.');
 }
 result.needs_input=readNeedsInput(result.needs_input);
 return result;
}
/** The photo question a reply answers: the latest one asked before the reply. */
export function photoQuestionAnswered<T extends {payload:Record<string,unknown>}>(thread:readonly {id:string}[],completed:readonly T[],replyId:string):T|undefined{
 const at=new Map(thread.map((comment,index)=>[comment.id,index])),reply=at.get(replyId);
 if(reply===undefined)return undefined;
 let found:T|undefined,foundAt=-1;
 for(const entry of completed){
  const asked=typeof entry.payload.question_comment_id==='string'?at.get(entry.payload.question_comment_id):undefined;
  if(entry.payload.needs_input_question===true&&Array.isArray(entry.payload.question_photo_ids)&&entry.payload.question_photo_ids.length&&asked!==undefined&&asked<reply&&asked>foundAt){found=entry;foundAt=asked;}
 }
 return found;
}
const correct:JobHandler=async(admin,job)=>{
 if(!job.post_id)throw new Error('Correction requires a post.');
 if(job.payload.correction_applied===true){
  if(job.payload.attachment_photo_id&&job.payload.needs_input_question===true)return;
  await markReady(job.post_id,admin,job.id);return;
 }
 let payload=job.payload;
 try {
  await waitForInitialAnalysis(admin,job.post_id);
 } catch (error) {
  if (typeof payload.attachment_photo_id!=='string'||typeof payload.added_media_id!=='string'||
      !(error instanceof ApiError)||error.status!==409) throw error;
  const {count,error:countError,status}=await photosInAttachmentScope(admin.from('post_media')
   .select('id',{head:true,count:'exact'}).eq('post_id',job.post_id).eq('kind','photo')
   .eq('not_eaten',false).eq('attachment_analysis_failed',false));
  if(countError||count===null)throw ioError('Recovery photos could not be counted.',countError,status);
  const addedPhotoId=payload.added_media_id;
  const fitsInitialAnalysis=count<=MAX_ANALYSIS_PHOTOS;
  if(fitsInitialAnalysis){
   // Keep retries from adding a photo already included in recovered initial items.
   payload={...payload,photo_in_initial_recovery:true};
   const {data,error,status}=await admin.from('jobs').update({payload}).eq('id',job.id)
    .eq('status','running').select('id').maybeSingle();
   if(error||!data)throw ioError('Recovery snapshot could not be saved.',error,status);
  }
  const {analyzeMeal}=await import('./analyze');
  await analyzeMeal(admin,job,fitsInitialAnalysis?addedPhotoId:undefined);
  await releaseLoadedPhotos();
 }
 const items=await loadCorrectionItems(admin,job.post_id,()=>recompute(admin,job));
 const [thread,completed]=await Promise.all([readWorkerComments(admin,job.post_id),readCorrectionProgress(admin,job.post_id)]);
 let window:ReturnType<typeof correctionWindow>;
 try{window=correctionWindow(thread??[],completed??[]);const reverted=new Set(thread.filter(comment=>comment.reverted_at).map(comment=>comment.id));window.pending=window.pending.filter(comment=>!reverted.has(comment.id));window.history=window.history.filter(comment=>!reverted.has(comment.id));}catch{throw ioError('correction: Correction history changed while loading.',undefined,503);}
 const photoAdded=payload.photo_added===true&&payload.photo_in_initial_recovery!==true;
 const priorQuestion=completed.find(entry=>
  entry.payload.correction_sequence===window.sequence&&entry.payload.needs_input_question===true);
 const photosOf=(entry:typeof priorQuestion)=>Array.isArray(entry?.payload.question_photo_ids)?entry.payload.question_photo_ids.filter((id):id is string=>typeof id==='string'):[];
 // An attachment leaves a reply to an open photo question for its own job,
 // which claims ahead of queued attachments and reads it with those photos.
 if(photoAdded&&photosOf(priorQuestion).length)window={...window,pending:[]};
 const latest=window.pending.at(-1);
 const target=latest&&!photoAdded?photoQuestionAnswered(thread??[],completed??[],window.pending[0]!.id)??(photosOf(priorQuestion).length?priorQuestion:undefined):undefined;
 // The question was asked before an attachment that has since completed: its
 // saved base is stale, so the reply is read as a correction of the current
 // meal beside the questioned photos (never the stale base, never dropped).
 const staleQuestion=Boolean(target&&target!==priorQuestion);
 const replyPhotos=target?photosOf(target):latest&&!photoAdded&&Array.isArray(priorQuestion?.payload.question_photo_ids)?photosOf(priorQuestion):undefined;
 const questionBase=staleQuestion?undefined:priorQuestion?.payload.question_food_base as {food_photo_ids?:string[]}|undefined;
 const answeringPhotoQuestion=Boolean(latest&&replyPhotos?.length&&questionBase);
 if(!latest&&!photoAdded){
  const {data:completed,error,status}=await admin.rpc('complete_empty_correction',{p_post_id:job.post_id,p_job_id:job.id});
  if(error)throw ioError('Correction completion could not be saved.',error,status);
  if(!completed)throw ioError('correction: A correction arrived while completing this attempt.',undefined,503);
  await markReady(job.post_id,admin,job.id);return;
 }
 const {data:prepared,error:prepareError,status:prepareStatus}=await admin.from('jobs').update({payload:{
  ...payload,correction_from_sequence:window.sequence,correction_pending_ids:window.pending.map(comment=>comment.id),
  ...(replyPhotos?{question_photo_ids:replyPhotos}:{}),
  ...(answeringPhotoQuestion?{photo_question_job_id:priorQuestion!.id,photo_question_through:latest!.id}:{}),
 }}).eq('id',job.id).eq('status','running').select('id').maybeSingle();
 if(prepareError)throw ioError('Correction snapshot could not be saved.',prepareError,prepareStatus);
 if(!prepared)throw ioError('correction: Correction snapshot could not be saved.',undefined,503);
 if(photoAdded||answeringPhotoQuestion){
  const {data:post,error:baseError,status:baseStatus}=await admin.from('posts').select('user_id,removal_analysis_base').eq('id',job.post_id).single();
  if(baseError)throw ioError('Food analysis base could not be read.',baseError,baseStatus);
  if(post.removal_analysis_base!=null){
   const {data:food,error:foodError,status:foodStatus}=await photosInAttachmentScope(admin.from('post_media').select('id').eq('post_id',job.post_id).eq('kind','photo').eq('not_eaten',false).eq('attachment_analysis_failed',false)).order('id');
   if(foodError)throw ioError('Added food photos could not be read.',foodError,foodStatus);
   const foodIds=(food??[]).map(photo=>photo.id);
   const added=job.payload.added_media_id;
   if(photoAdded&&(typeof added!=='string'||!foodIds.includes(added)))throw Error('Added photo is missing from the meal snapshot.');
   const stored=questionBase??post.removal_analysis_base;
   const storedIds=(stored as {food_photo_ids?:string[]}).food_photo_ids??[];
   const previous=readRemovalAnalysisBase(stored,storedIds);
   if(!previous||previous.food_photo_ids.some(id=>!foodIds.includes(id)))throw Error('Stored food base no longer matches the meal.');
   const knownFoodIds=new Set(previous.food_photo_ids);
   const priorAnswers=priorQuestion?.payload.photo_question_answer_ids;
   const appended=answeringPhotoQuestion
    ?await answerRemovalBaseQuestion(admin,job.post_id,job,{base:previous,foodIds,questionPhotoIds:replyPhotos!,pending:window.pending,history:window.history,
      priorAnswers:Array.isArray(priorAnswers)?priorAnswers.filter((id):id is string=>typeof id==='string'):[]})
    :await appendRemovalBasePhotos(admin,job.post_id,previous,foodIds,foodIds.filter(id=>!knownFoodIds.has(id)),job);
   if(appended.question){
    await flushJobTraces(admin);
    const {data,error,status}=await admin.rpc('persist_food_photo_question',{
     p_post_id:job.post_id,p_job_id:job.id,p_expected:items.map(item=>item.id),
     p_question:appended.question,p_question_photo_ids:appended.questionPhotoIds,p_progress:appended.questionBase,
    });
    if(error)throw ioError('Added photo question could not be saved.',error,status);
    if(data)await sendPostPush(admin,job.post_id,appended.question.question);
    return;
   }
   const base=appended.base;
   const comments=thread.filter(comment=>comment.author==='user'&&!comment.reverted_at);
   const {data:photos,error:photoError,status:photoStatus}=await photosInAttachmentScope(admin.from('post_media').select('id,storage_path').eq('post_id',job.post_id).eq('kind','photo').eq('not_eaten',true).eq('attachment_analysis_failed',false)).order('position').order('id');
   if(photoError)throw ioError('Leftovers photos could not be read.',photoError,photoStatus);
   const replayed=await replayFoodBase(admin,job.post_id,removalBaseItems(base),comments.filter(comment=>!base.photo_answer_ids?.includes(comment.id)),photos??[],post.user_id);
   const totals=sumNutrition(replayed.items),labels=approximationLabels(replayed.items);
   const reply=mealSummaryMessage(totals,labels,replayed.items.map(item=>({name:item.name,sourceRef:item.source_ref})));
   await flushJobTraces(admin);
   const {error,status}=await admin.rpc('persist_food_photo_correction',{p_post_id:job.post_id,p_job_id:job.id,p_expected:items.map(item=>item.id),p_items:replayed.rows.map(row=>{const same=items.filter(item=>item.name===row.name);return {...row,supersedes:same.length===1?same[0].id:null};}),p_message:reply,p_base:base,p_comments:comments.map(comment=>comment.id),p_photos:(photos??[]).map(photo=>photo.id)});
   if(error)throw ioError('Added photo and food analysis base could not be saved.',error,status);
   await markReady(job.post_id,admin,job.id);return;
  }
 }
 const addedMediaId=photoAdded&&typeof payload.added_media_id==='string'?payload.added_media_id:undefined;
 const {rows,result,approximations}=await replayCorrection(admin,job.post_id,items,window.pending,window.history,photoAdded,false,addedMediaId,replyPhotos);
 const totals=sumNutrition(rows.map(row=>({...row.nutrition,name:row.name})));
 const reply=mealSummaryMessage(totals,approximations,rows.map(row=>({name:row.name,sourceRef:row.nutrition.source_ref})));
  await flushJobTraces(admin);
 const {error,status}=await admin.rpc(photoAdded?'persist_photo_correction':result.needs_input?'persist_correction_question':'persist_correction',{p_post_id:job.post_id,p_job_id:job.id,p_expected:items.map(i=>i.id),...(!photoAdded?{p_through:latest!.id}:{}),p_items:rows,p_message:reply,...(photoAdded?{p_question:result.needs_input}:result.needs_input?{p_question:result.needs_input}:{})});
 if(error)throw ioError('Correction transaction failed.',error,status);
 if(!result.needs_input)await markReady(job.post_id,admin,job.id);
 else await sendPostPush(admin,job.post_id,result.needs_input.question);
};
export async function replayCorrection(admin:import('@supabase/supabase-js').SupabaseClient,postId:string,items:import('@/lib/nutrition/totals').CurrentItem[],pending:Parameters<typeof correctionWindow>[0],history:Parameters<typeof correctionWindow>[0]=[],photoAdded=false,replaying=false,addedMediaId?:string,onlyMediaIds?:readonly string[]){
 const grossItems=items.map(beforeLeftovers);
 const photoQuery=()=>photosInAttachmentScope(admin.from('post_media').select('id,storage_path,position')
  .eq('post_id',postId).eq('kind','photo').eq('not_eaten',false).eq('attachment_analysis_failed',false));
 if(onlyMediaIds&&(onlyMediaIds.length===0||onlyMediaIds.length>8))throw Error('Invalid food photo batch.');
 const limit=addedMediaId?7:8;
 const contextQuery=onlyMediaIds?photoQuery().in('id',onlyMediaIds).order('position').limit(8)
  :(addedMediaId?photoQuery().neq('id',addedMediaId):photoQuery()).order('position').order('id');
 const [photoContext,added,carousel]=await Promise.all([
  contextQuery,
  addedMediaId?photoQuery().eq('id',addedMediaId).maybeSingle():null,
  // A typed correction may name photos by number ("photo 20"): count the carousel as
  // the owner sees it now, including photos added after this job's cutoff, so the
  // number matches the screen; only photos in this job's scope can be sent.
  onlyMediaIds?null:admin.from('post_media').select('id,position').eq('post_id',postId).eq('kind','photo').order('position').order('id'),
 ]);
 if(photoContext.error)throw ioError('Correction photos could not be read.',photoContext.error,photoContext.status);
 if(carousel?.error)throw ioError('Correction photos could not be read.',carousel.error,carousel.status);
 if(!onlyMediaIds&&photoContext.data){
  const eligible=new Map(photoContext.data.map(photo=>[photo.id,photo]));
  const chosen=chooseCorrectionPhotos((carousel?.data??[]).map(photo=>({id:photo.id,position:photo.position,eligible:eligible.has(photo.id)})),pending.map(comment=>comment.body),limit);
  photoContext.data=chosen.map(photo=>eligible.get(photo.id)!);
 }
 if(onlyMediaIds&&photoContext.data?.length!==onlyMediaIds.length)throw ioError('Food photo batch changed.',undefined,503);
 if(added&&(added.error||!added.data))throw ioError('Added correction photo could not be read.',added.error,added.status);
 const media=[...(photoContext.data??[]),...(added?.data?[added.data]:[])];
 const inputDigests:string[]=[];
 const content:Record<string,unknown>[]=[{type:'input_text',text:JSON.stringify({items:grossItems.map((i,index)=>({id:i.id,name:i.name,portion_text:i.portion_text,portion_grams:i.portion_grams,calories:i.calories,recorded_leftovers_grams:i.not_eaten_grams??null,region_index:index,box:i.box})),history:boundedHistory(history),pending_messages:pending,photo_added:photoAdded})}];
 if(media?.length){
  const {data:post,error:ownerError,status:ownerStatus}=await admin.from('posts').select('user_id').eq('id',postId).maybeSingle();
  if(ownerError)throw ioError('Correction photo owner could not be read.',ownerError,ownerStatus);
  if(!post)throw new Error('Correction meal could not be read.');
  for(const photo of media){
  if(!isOwnedPhotoPath(photo.storage_path,post.user_id,postId))throw new Error('Correction photo path does not belong to this meal.');
  const {data,error}=await loadPhoto(admin, photo.storage_path);
  if(error)throw ioError('Correction photo could not be opened.',error);
  if(!data)throw new Error('Correction photo could not be opened.');
  const input=Buffer.from(await data.arrayBuffer());inputDigests.push(photoInputDigest(input));
  content.push({type:'input_image',image_url:`data:${data.type||'image/jpeg'};base64,${input.toString('base64')}`});
  }
 }
 const expectedByIndex=new Map<number,NonNullable<ReturnType<typeof readDrinkCorrection>>>();
 for(const comment of pending){const value=readDrinkCorrection(comment.body);if(value)expectedByIndex.set(value.index,value);}
 const expectedDrinks=[...expectedByIndex.values()];
 const wineByIndex=new Map<number,NonNullable<ReturnType<typeof readWineCorrection>>>();
 for(const comment of pending){const value=readWineCorrection(comment.body);if(value)wineByIndex.set(value.index,value);}
 const expectedWines=[...wineByIndex.values()];
 for(const e of expectedWines)if(!readResolution(items[e.index]?.resolution)?.wine)throw Error('drink_correction_not_exact');
 if(expectedWines.length)content.push({type:'input_text',text:'Apply these exact wine volume edits. Keep each source region_index, exact existing name and portion_text "<ml> ml"; keep must be null. Preserve all other items. '+JSON.stringify(expectedWines)});
 const {data:author,error:authorError,status:authorStatus}=await admin.from('posts').select('author_locale').eq('id',postId).single();
 if(authorError)throw ioError('Correction author locale could not be read.',authorError,authorStatus);
 const schema=withJapaneseNames(correctionSchema(items.length),author.author_locale);
 const responseSchema=expectedDrinks.length?{...schema,required:[...schema.required,'drink_corrections'],properties:{...schema.properties,drink_corrections:{type:'array',items:{type:'object',additionalProperties:false,required:['index','name','ml','caffeineMg'],properties:{index:{type:'integer'},name:{type:'string'},ml:{type:'number'},caffeineMg:{type:'number'}}}}}}:schema;
 if(expectedDrinks.length)content.push({type:'input_text',text:'These fixed-template drink edits require exact values. Return drink_corrections with index,name,ml,caffeineMg for each requested item; use that source index in items, the exact name and portion_text "<ml> ml". Do not estimate the entered caffeine. For changed drinks, return portion_grams only when the mass can be estimated from the photo or known portion; never assume that millilitres equal grams. Leave mass null when unknown. '+JSON.stringify(expectedDrinks)});
 const response=await createResponse({model:'muse-spark-1.3',instructions:correctPrompt+'\n'+PHOTO_SCREEN_PROMPT+(author.author_locale==='ja'?japaneseRetrievalInstruction:''),input:[{type:'message',role:'user',content}],text:{format:{type:'json_schema',name:'correct',schema:responseSchema,strict:true}},max_output_tokens:4096});
 if(response.status!=='completed'||!response.outputText||response.refusal)throw new MetaApiError(500,'Correction did not finish.');
 let screening:unknown;try{screening=(JSON.parse(response.outputText) as {photo_safety?:unknown})?.photo_safety;}catch{/* The existing parser reports malformed JSON below. */}
 await recordScreenedPhotoInputs(inputDigests,screening);
 const result=parse(response.outputText);
 if(onlyMediaIds&&replaying&&result.needs_input)return {rows:[],result,approximations:[]};
 exactDrinkCorrections(expectedDrinks,items,JSON.parse(response.outputText).drink_corrections,result.items);
 exactWineCorrections(expectedWines,items,result.items);
 const resolutionBudget=nutritionResolutionBudget();
 const {data:context,error:contextError,status:contextStatus}=await admin.from("posts").select("caption").eq("id",postId).abortSignal(resolutionBudget).single();
 if(contextError)throw ioError("Correction context could not be read.",contextError,resolutionBudget.aborted?503:contextStatus);
 const potContext={caption:context.caption??"",names:result.items.map(item=>item.name),items:result.items.map(item=>({name:item.name,portionText:item.portion_text})),corrections:[...history,...pending].filter(comment=>comment.author==="user").map(comment=>comment.body)};
 const kept=new Set<string>();
 const resolutionItems=result.items.map(item=>{
  const old=item.keep?grossItems.find(i=>i.id===item.keep):undefined;
  if(item.keep&&(!old||kept.has(item.keep)||old.name!==item.name||old.portion_text!==item.portion_text||(old.portion_grams==null?null:toNumber(old.portion_grams))!==item.portion_grams))throw new MetaApiError(500,'Correction changed an item marked unchanged.');
  if(item.keep)kept.add(item.keep);
  if(item.region_index!==null&&(item.region_index<0||item.region_index>=items.length))throw new MetaApiError(500,'Invalid source item index.');
  // Intended name match: an item the model returns without a region index adopts the photo region
  // and history of the one prior item with the same name; with zero or several same-named items it gets none.
  // PM decision (item 16): a new item sharing a prior item's name is that item.
  const named=items.filter(prior=>prior.name===item.name);
  const region=old??(item.region_index===null?(named.length===1?named[0]:undefined):items[item.region_index]);
  return {item,old,region};
 });
 const protectedSources=new Set<string>();
 for(const {old,region:sourceRegion} of resolutionItems){const region=old??sourceRegion;if(region?.not_eaten_grams!=null){if(protectedSources.has(region.id))throw new MetaApiError(500,'Correction duplicated a food with recorded leftovers.');protectedSources.add(region.id);}}
 const matchFood=createMealReferenceMatcher(admin);
 const rows=await resolveNutritionItems(resolutionItems,resolutionBudget,async({item,old,region},_index,signal)=>{
  let nutrition:Omit<NutritionRow,'post_item_id'|'micronutrients'>&{micronutrients:unknown[]};
  const excluded=excludeSharedItem(item.name,potContext);
  const counting=Boolean(sharedPotMarker((old??region)?.source_ref))&&!excluded;
  const portion=thinPotPortion({name:item.name,portionText:item.portion_text,portionGrams:item.portion_grams},potContext);
  let grams=old&&!counting?item.portion_grams:portion.grams;
  if(portion.adjusted||excluded||counting)await recordCall("fdc",{event:"hot_pot_correction_policy",name:item.name,modelGrams:item.portion_grams},async()=>({excluded,counting,...portion}),value=>({text:value}));
  const enteredDrink=expectedDrinks.find(value=>value.index===item.region_index);
  const priorVolume=retainedDrinkVolume(region?.portion_text);
  const wineMl=readResolution(region?.resolution)?.wine&&region?.name===item.name?item.portion_text?.match(/^(\d+(?:\.\d+)?) ml$/):null;
  if(excluded){nutrition={...sharedNutrition(sharedPotKind(item.name)!,old??region??null),...(author.author_locale==='ja'?{name_ja:readJapaneseName(item.name_ja)}:{})};}
  else if(wineMl&&priorVolume&&priorVolume>0){
   nutrition=rescaleStoredAmounts({...retainedNutrition(region!),post_item_id:region!.id},priorVolume,Number(wineMl[1]));
   item.portion_grams=region!.portion_grams==null?null:toNumber(region!.portion_grams)*Number(wineMl[1])/priorVolume;
   await traceNutritionReuse(item.name,nutrition,'retained',region!.id);
  }else if(enteredDrink&&region?.name===item.name&&!nutritionUnavailable(region)&&priorVolume&&priorVolume>0){
   nutrition=rescaleStoredAmounts({...retainedNutrition(region),post_item_id:region.id},priorVolume,enteredDrink.ml);
   item.portion_grams=region.portion_grams==null?null:toNumber(region.portion_grams)*enteredDrink.ml/priorVolume;
   grams=item.portion_grams;
   await traceNutritionReuse(item.name,nutrition,"retained",region.id);
  } else if(old&&!counting&&(!nutritionUnavailable(old)||/^mext:\d{5}$/.test(old.source_ref??''))){
   nutrition={...(old.name_ja?{name_ja:old.name_ja}:{}),calories:old.calories,protein_g:old.protein_g,carbs_g:old.carbs_g,fat_g:old.fat_g,fibre_g:old.fibre_g,sugar_g:old.sugar_g,sodium_mg:old.sodium_mg,micronutrients:old.micronutrients,source_ref:old.source_ref,resolution:old.resolution??null,food_category:old.food_category ?? null,...storedRecordMetadata(old)};
   await traceNutritionReuse(item.name,nutrition,"unchanged",old.id);
  } else {
   const retained=counting?null:replaying&&region?.name===item.name?rescalePortionNutrition({...retainedNutrition(region),post_item_id:region.id},region.portion_grams,grams,region.portion_text,item.portion_text):region?.name===item.name?await resolvePortionNutrition(admin,postId!,region.id,item.name,grams,item.portion_text,signal):null;
   if(retained&&(!nutritionUnavailable(retained)||/^mext:\d{5}$/.test(retained.source_ref??'')||itemAppName({...retained,name:item.name})!==null))nutrition=retained;
   else {
   const match=await matchFood(item.name,[potContext.caption,...potContext.corrections].join('\n'),signal,{approximate:true,allowVolume:drinkVolume(item.portion_text)!==null,portionText:item.portion_text,mealNames:potContext.names},foodSourceContext(author.author_locale,item.name_ja));
   const volume=match.reference?.source==='mext'?null:await resolveMatchedDrinkNutrition(admin,match.food,item.name,item.portion_text,grams,match.unavailable,signal);
   if(volume){grams=volume.grams;item.portion_grams=volume.grams;item.portion_text=volume.portionText;}
   const n=volume?.scaled??scaleFoodReference(match.reference??(match.food?{source:'usda',food:match.food}:null),grams,match.unavailable);
   nutrition={...(author.author_locale==='ja'?{name_ja:readJapaneseName(item.name_ja)}:{}),calories:n.calories,protein_g:n.proteinG,carbs_g:n.carbsG,fat_g:n.fatG,fibre_g:n.fibreG,sugar_g:n.sugarG,sodium_mg:n.sodiumMg,resolution:match.resolution??null,micronutrients:n.micronutrients,source_ref:n.sourceRef,record_description:n.recordDescription,record_data_type:n.recordDataType,food_category:n.foodCategory ?? null};
   }
  }
  // Exact user values survive with unknown nutrition when no declared mass exists.
  const carried=carryLeftovers({name:item.name,portion_text:item.portion_text,portion_grams:wineMl?item.portion_grams:grams,box:old?old.box:region?.box??null,mask_path:old?old.mask_path:region?.mask_path??null,supersedes:old?.id??region?.id??null,nutrition},items.find(prior=>prior.id===(old?.id??region?.id)),{reuseUnchanged:!counting&&!excluded});
  // Shared exclusions are known zeros even when the entire portion is uneaten.
  return excluded?{...carried,nutrition}:carried;
 });
 // The model confirmed the exact typed values. These nutrients are user input,
 // not an estimated density or USDA caffeine; preserve that provenance.
 for(const expected of expectedDrinks){
  const original=items[expected.index];
  const row=rows.find(row=>row.supersedes===original.id);
  if(!row)throw Error('drink_correction_not_exact');
  row.portion_text=`${expected.ml} ml`;
  const existingMicros=requireStoredNutrition({...row.nutrition,post_item_id:original.id,micronutrients:row.nutrition.micronutrients as StoredNutrient[]}).micronutrients;
  row.nutrition={...row.nutrition,food_category:row.nutrition.food_category??'Beverages',
   micronutrients:[...existingMicros.filter(n=>n.nutrientId!==1051&&n.nutrientId!==1057),
    {nutrientId:1051,nutrientName:'Water',unitName:'G',value:expected.ml,basis:'portion'},
    {nutrientId:1057,nutrientName:'Caffeine',unitName:'MG',value:expected.caffeineMg,basis:'portion',userEntered:true}]};
 }
 // A model omission must never delete an earlier leftover record.
 for(const prior of items.filter(item=>item.not_eaten_grams!=null&&!protectedSources.has(item.id))){rows.push({...prior,portion_grams:prior.portion_grams==null?null:toNumber(prior.portion_grams),supersedes:prior.id,nutrition:retainedNutrition(prior)});}

 return {rows,result,approximations:approximationLabels(rows.map(row=>({name:row.name,...row.nutrition})))};
}
export default correct;
