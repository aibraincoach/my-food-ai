import {PHOTO_SCREEN_PROMPT} from '@/lib/moderation/photo-safety';
import {photoInputDigest} from '@/lib/moderation/screened-photo';
import {recordScreenedPhotoInputs} from '@/lib/moderation/photo-screen-context';
import {storedRecordMetadata} from '@/lib/fdc/record-metadata';
import {createMealReferenceMatcher} from '@/lib/mext/meal-match';
import {foodSourceContext,readJapaneseName,withJapaneseNames,japaneseRetrievalInstruction} from '@/lib/mext/context';
import {scaleFoodReference} from '@/lib/mext/resolve';
import {freshRemovalAnalysisBase,removalBaseItems} from '@/lib/worker/removal-analysis-base';
import {replayFoodBase} from '@/lib/worker/replay-food-base';
import {HandEditStop,handEdits,readItemHistory,startingRevision} from '@/lib/worker/hand-edits';
import {resolveMatchedDrinkNutrition} from '@/lib/fdc/drink-volume-nutrition';
import {photoDrinkVolume as drinkVolume,retainedDrinkVolume} from '@/lib/intake/drink-volume';
import {itemAppName} from '@/lib/nutrition/app-name';
import {readWineCorrection,exactWineCorrections} from '@/lib/intake/wine-correction';
import {readResolution} from '@/lib/nutrition/resolution';
import { readDrinkCorrection, exactDrinkCorrections } from "@/lib/intake/meal-drink-correction";
import { flushJobTraces } from "@/lib/trace/batch";
import { loadPhoto } from "@/lib/pipeline/photo-loader";
import {excludeSharedItem,sharedPotKind,sharedPotMarker,sharedNutrition,thinPotPortion} from '@/lib/nutrition/hot-pot';
import {recordCall} from '@/lib/trace/record';
import { approximationLabels } from "@/lib/fdc/approximation-metadata";
import {beforeLeftovers,carryLeftovers,retainedNutrition} from '@/lib/pipeline/leftovers';
import { sendPostPush } from "@/lib/push/send";
import {readNeedsInput,type NeedsInput} from '@/lib/pipeline/needs-input';
import {keptNotFoodRow} from '@/lib/pipeline/kept-not-food';
import { readWorkerComments } from '@/lib/posts/worker-comments';
import { readCorrectionProgress } from '@/lib/posts/timeline';
import { nutritionUnavailable } from "@/lib/nutrition/available";
import { resolvePortionNutrition, rescalePortionNutrition } from "@/lib/nutrition/portion";
import recompute from "./recompute";
import { loadCorrectionItems, waitForInitialAnalysis } from "@/lib/pipeline/correction-ready";
import { ioError } from "@/lib/worker/errors";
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
import { markReady, finishQuestionCopies } from '@/lib/pipeline/persist';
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
const correct:JobHandler=async(admin,job)=>{
 if(!job.post_id)throw new Error('Correction requires a post.');
 await waitForInitialAnalysis(admin,job.post_id);
 if(job.payload.correction_applied===true&&job.payload.question_held===true&&await finishQuestionCopies(admin,job.post_id,job.id,true))return;
 if(job.payload.correction_applied===true){await markReady(job.post_id,admin,job.id);return;}
 const items=await loadCorrectionItems(admin,job.post_id,()=>recompute(admin,job));
 const [thread,completed]=await Promise.all([readWorkerComments(admin,job.post_id),readCorrectionProgress(admin,job.post_id)]);
 let window;
 try{window=correctionWindow(thread??[],completed??[]);const reverted=new Set(thread.filter(comment=>comment.reverted_at).map(comment=>comment.id));window.pending=window.pending.filter(comment=>!reverted.has(comment.id));window.history=window.history.filter(comment=>!reverted.has(comment.id));}catch{throw ioError('correction: Correction history changed while loading.',undefined,503);}
 const latest=window.pending.at(-1);
 const photoAdded=job.payload.photo_added===true;
 if(!latest&&!photoAdded){
  const {data:completed,error,status}=await admin.rpc('complete_empty_correction',{p_post_id:job.post_id,p_job_id:job.id});
  if(error)throw ioError('Correction completion could not be saved.',error,status);
  if(!completed)throw ioError('correction: A correction arrived while completing this attempt.',undefined,503);
  await markReady(job.post_id,admin,job.id);return;
 }
 const {data:prepared,error:prepareError,status:prepareStatus}=await admin.from('jobs').update({payload:{...job.payload,correction_from_sequence:window.sequence,correction_pending_ids:window.pending.map(comment=>comment.id)}}).eq('id',job.id).eq('status','running').select('id').maybeSingle();
 if(prepareError)throw ioError('Correction snapshot could not be saved.',prepareError,prepareStatus);
 if(!prepared)throw ioError('correction: Correction snapshot could not be saved.',undefined,503);
 let keptBase:Awaited<ReturnType<typeof freshRemovalAnalysisBase>>|null=null;
 if(photoAdded){
  const {data:post,error:baseError,status:baseStatus}=await admin.from('posts').select('user_id,removal_analysis_base').eq('id',job.post_id).single();
  if(baseError)throw ioError('Food analysis base could not be read.',baseError,baseStatus);
  if(post.removal_analysis_base!=null){
   const {data:food,error:foodError,status:foodStatus}=await admin.from('post_media').select('id').eq('post_id',job.post_id).eq('kind','photo').eq('not_eaten',false).order('id');
   if(foodError)throw ioError('Added food photos could not be read.',foodError,foodStatus);
   const base=await freshRemovalAnalysisBase(admin,job.post_id,job.id,(food??[]).map(photo=>photo.id));
   const comments=thread.filter(comment=>comment.author==='user'&&!comment.reverted_at);
   const {data:photos,error:photoError,status:photoStatus}=await admin.from('post_media').select('id,storage_path').eq('post_id',job.post_id).eq('kind','photo').eq('not_eaten',true).order('position').order('id');
   if(photoError)throw ioError('Leftovers photos could not be read.',photoError,photoStatus);
   const history=await readItemHistory(admin,job.post_id);
   let replayed:Awaited<ReturnType<typeof replayFoodBase>>|null=null;
   try{replayed=await replayFoodBase(admin,job.post_id,removalBaseItems(base),comments,photos??[],post.user_id,handEdits(history,thread,startingRevision(history,thread).analysed,false));}
   catch(cause){if(!(cause instanceof HandEditStop))throw cause;}
   // A change made by hand that can't be placed among the newly read foods: read the added photo against the meal as it is now.
   if(replayed){
   const totals=sumNutrition(replayed.items),labels=approximationLabels(replayed.items);
   const reply=mealSummaryMessage(totals,labels,replayed.items.map(item=>({name:item.name,sourceRef:item.source_ref})));
   await flushJobTraces(admin);
   const {error,status}=await admin.rpc('persist_food_photo_correction',{p_post_id:job.post_id,p_job_id:job.id,p_expected:items.map(item=>item.id),p_items:replayed.rows.map(row=>{const same=items.filter(item=>item.name===row.name);return {...row,supersedes:same.length===1?same[0].id:null};}),p_message:reply,p_base:base,p_comments:comments.map(comment=>comment.id),p_photos:(photos??[]).map(photo=>photo.id)});
   if(error)throw ioError('Added photo and food analysis base could not be saved.',error,status);
   await markReady(job.post_id,admin,job.id);return;
   }
   // A later removal starts from this analysis, so it has to match the photos the meal has now. It is saved with the foods.
   keptBase=base;
  }
 }
 const {rows,result,approximations}=await replayCorrection(admin,job.post_id,items,window.pending,window.history,photoAdded);
 // #1827: a typed entry the model still calls not food after the person's answer
 // is saved with their words and no nutrition, never held on a second question.
 type CorrectionRow=(typeof rows)[number];
 let kept: CorrectionRow|null=null;
 if(items.length===0&&rows.length===0&&(result.needs_input===null||result.needs_input.short==='No food found')){
  const {data:captionRow,error:captionError,status:captionStatus}=await admin.from('posts').select('caption').eq('id',job.post_id).maybeSingle();
  if(captionError)throw ioError('Meal caption could not be read.',captionError,captionStatus);
  const {count:photoCount,error:photoError,status:photoStatus}=await admin.from('post_media').select('id',{count:'exact',head:true}).eq('post_id',job.post_id).eq('kind','photo');
  if(photoError)throw ioError('Meal photos could not be read.',photoError,photoStatus);
  kept=keptNotFoodRow(result.needs_input,(captionRow?.caption??'').trim()||latest?.body,rows.length,(photoCount??0)===0) as CorrectionRow|null;
 }
 if(kept){rows.push(kept);result.needs_input=null;}
 const totals=sumNutrition(rows.map(row=>({...row.nutrition,name:row.name})));
 const reply=mealSummaryMessage(totals,approximations,rows.map(row=>({name:row.name,sourceRef:row.nutrition.source_ref})));
  await flushJobTraces(admin);
 const {error,status}=await admin.rpc(photoAdded?(keptBase?'persist_photo_correction_with_base':'persist_photo_correction'):result.needs_input?'persist_correction_question':'persist_correction',{p_post_id:job.post_id,p_job_id:job.id,p_expected:items.map(i=>i.id),...(!photoAdded?{p_through:latest!.id}:{}),p_items:rows,p_message:reply,...(photoAdded?{p_question:result.needs_input,...(keptBase?{p_base:keptBase}:{})}:result.needs_input?{p_question:result.needs_input}:{})});
 if(error)throw ioError('Correction transaction failed.',error,status);
 if(!result.needs_input)await markReady(job.post_id,admin,job.id);
 else{await sendPostPush(admin,job.post_id,result.needs_input.question);await finishQuestionCopies(admin,job.post_id,job.id,false);}
};
export async function replayCorrection(admin:import('@supabase/supabase-js').SupabaseClient,postId:string,items:import('@/lib/nutrition/totals').CurrentItem[],pending:Parameters<typeof correctionWindow>[0],history:Parameters<typeof correctionWindow>[0]=[],photoAdded=false,replaying=false){
 const grossItems=items.map(beforeLeftovers);
 const {data:media,error:mediaError,status:mediaStatus}=await admin.from('post_media').select('storage_path').eq('post_id',postId).eq('kind','photo').eq('not_eaten',false).order('position');
 if(mediaError)throw ioError('Correction photo could not be read.',mediaError,mediaStatus);
 const inputDigests:string[]=[];
 const content:Record<string,unknown>[]=[{type:'input_text',text:JSON.stringify({items:grossItems.map((i,index)=>({id:i.id,name:i.name,portion_text:i.portion_text,portion_grams:i.portion_grams,calories:i.calories,recorded_leftovers_grams:i.not_eaten_grams??null,region_index:index,box:i.box})),history:boundedHistory(history.map(row=>({...row,handEdit:undefined}))),pending_messages:pending,photo_added:photoAdded})}];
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
