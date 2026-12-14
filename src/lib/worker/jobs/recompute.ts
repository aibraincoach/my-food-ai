import {photosInAttachmentScope} from '@/lib/pipeline/attachment-photo-scope';
import {checkWording} from '@/lib/pipeline/wording-check';
import {mealSummaryMessage,formatCommentMessage,type MealSummaryMessage} from '@/lib/posts/comment-message';
import {createMealReferenceMatcher} from '@/lib/mext/meal-match';
import {foodSourceContext} from '@/lib/mext/context';
import {scaleFoodReference} from '@/lib/mext/resolve';
import {repairSavedCopy} from '@/lib/posts/saved-copy-repair';
import {replayFoodBase} from '@/lib/worker/replay-food-base';
import {freshRemovalAnalysisBase,readRemovalAnalysisBase,removalBaseItems,type RemovalAnalysisBase} from '@/lib/worker/removal-analysis-base';
import {resolveMatchedDrinkNutrition} from '@/lib/fdc/drink-volume-nutrition';
import {photoDrinkVolume} from '@/lib/intake/drink-volume';
import {itemAppName} from '@/lib/nutrition/app-name';
import { flushJobTraces } from "@/lib/trace/batch";
import {nutritionTranslator} from '@/i18n/nutrition';
const locale='en',tn=nutritionTranslator(locale);
import {excludeSharedItem,sharedPotKind,sharedNutrition,thinPotPortion,PINNED_SOURCE as PACKAGE_SOURCE} from '@/lib/nutrition/hot-pot';
import {recordCall} from '@/lib/trace/record';
import { approximationLabels } from "@/lib/fdc/approximation-metadata";
import { nutritionUnavailable } from "@/lib/nutrition/available";
import { resolvePortionNutrition } from "@/lib/nutrition/portion";
import { ioError } from "@/lib/worker/errors";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { JobRow } from "@/lib/queue/claim";
import { resolveNutritionItems } from "@/lib/fdc/resolve-items";
import { traceNutritionReuse, nutritionResolutionBudget } from "@/lib/fdc/match";
import { markReady, refreshOperatorSavedMeal } from "@/lib/pipeline/persist";
import { toNumber } from "@/lib/nutrition/totals";

// The nutrition sources that scripts/numbers/11-rematch.sql carries over: a barcode, a label or the person's own numbers.
export {PACKAGE_SOURCE};

export default async function recompute(admin: SupabaseClient, job: JobRow): Promise<void> {
  if (!job.post_id) throw new Error("recompute: post is required.");
  // Screen-only (fail_job, after a retriable attachment failure): no meal work.
  // runJob screens the meal's pending photos after this returns.
  if (job.payload.reason === "photo_screen") return;
  if(job.payload.reason==='media_removed'||job.payload.reason==='correction_reverted'){await rebuildRemoved(admin,job);return;}
  if (job.payload.reason === "drink_sync") {
    if(job.payload.saved_copy_repair===true){
      if(typeof job.payload.owner_id!=='string'||!Array.isArray(job.payload.saved_copy_sheets))throw new Error('Saved copy repair owner is missing.');
      await repairSavedCopy(admin,job.post_id,job.payload.owner_id,job.payload.saved_copy_sheets);
    }
    // Copies already hold exact nutrition. This durable repair must not resolve
    // food again, send another push, or save another meal.
    await markReady(job.post_id, admin, job.id, { notify: false, saveMeal: false });
    await refreshOperatorSavedMeal(admin, job);
    return;
  }
  const { data: items, error, status: itemsStatus } = await admin.from("current_post_items")
    .select("id,name,portion_grams,portion_text,supersedes,gtin,created_at").eq("post_id", job.post_id);
  if (error) throw ioError(`recompute items: ${error.message}`, error, itemsStatus);
 const resolutionBudget=nutritionResolutionBudget();
  const {data:context,error:contextError,status:contextStatus}=await admin.from("posts").select("caption,author_locale").eq("id",job.post_id).abortSignal(resolutionBudget).single();
  if(contextError)throw ioError("Recompute context could not be read.",contextError,resolutionBudget.aborted?503:contextStatus);
  if (items?.length) {
    const rematch=job.payload.operator==="rematch";
    const potContext={caption:context.caption??"",names:items.map(item=>item.name),items:items.map(item=>({name:item.name,portionText:item.portion_text}))};
    const { data: existing, error: nutritionError, status: nutritionStatus } = await admin.from("item_nutrition")
      .select("post_item_id,source_ref,calories,protein_g,carbs_g,fat_g,fibre_g,sugar_g,sodium_mg,micronutrients,food_category,resolution,name_ja").in("post_item_id", items.map((item) => item.id)).abortSignal(resolutionBudget);
    if (nutritionError) throw ioError(`recompute nutrition: ${nutritionError.message}`, nutritionError, nutritionStatus);
    // 11-rematch leaves unpinned supersedes null so ordinary repair cannot
    // reuse the rejected reference. Retain its historical provenance only.
    const times=[...new Set(items.flatMap(item=>item.created_at?[item.created_at]:[]))];
    const historical: {name:string;portion_text:string|null;portion_grams:unknown;item_nutrition:unknown}[]=[];
    if(rematch&&times.length&&items.some(item=>excludeSharedItem(item.name,potContext))){
      const prior=await admin.from("post_items").select("name,portion_text,portion_grams,item_nutrition(*)").eq("post_id",job.post_id).in("superseded_at",times).abortSignal(resolutionBudget);
      if(prior.error)throw ioError("Rematch provenance could not be read.",prior.error,prior.status);
      historical.push(...(prior.data??[]));
    }
    const complete = new Map((existing ?? []).map((row) => [row.post_item_id,row]));
    const matchFood=createMealReferenceMatcher(admin);
    const quantities:{id:string;portion_grams:number|null;portion_text:string|null}[]=[];
    const resolved = await resolveNutritionItems(items,resolutionBudget,async (item,_index,signal) => {
      const stored = complete.get(item.id);
      // The operator's UUID bridge carries only a hidden retrieval key. It is
      // not nutrition authority, including for GTIN rows with a retained parent.
      const hiddenOnly=rematch&&stored?.name_ja&&stored.source_ref==null&&stored.resolution==null
        &&[stored.calories,stored.protein_g,stored.carbs_g,stored.fat_g,stored.fibre_g,stored.sugar_g,stored.sodium_mg].every(value=>value==null)
        &&Array.isArray(stored.micronutrients)&&stored.micronutrients.length===0;
      const prior = hiddenOnly?undefined:stored;
      if (prior && (!rematch||item.gtin||PACKAGE_SOURCE.test(prior.source_ref??"")) && (!nutritionUnavailable(prior)||rematch||/^mext:\d{5}$/.test(prior.source_ref??''))) {
        await traceNutritionReuse(item.name,prior,"existing_item",item.id);
        return null;
      }
      // Resolve all item data before issuing the one atomic nutrition write.
      const retained = await resolvePortionNutrition(admin, job.post_id!, item.supersedes, item.name, item.portion_grams, item.portion_text,signal);
      // #989: a barcode, label or typed row came from the package or the person, not from a USDA search. A search by
      // its name cannot do better (a label's 140 kcal became NULL under the name "Packaged food"), so it is kept as it is.
      if (retained && (!rematch||item.gtin||PACKAGE_SOURCE.test(retained.source_ref ?? "")||itemAppName({...retained,name:item.name})!==null) && (!nutritionUnavailable(retained) || itemAppName({...retained,name:item.name})!==null || PACKAGE_SOURCE.test(retained.source_ref ?? ""))) return {...retained,post_item_id:item.id};
      const portion=rematch?thinPotPortion({name:item.name,portionText:item.portion_text,portionGrams:item.portion_grams==null?null:toNumber(item.portion_grams)},potContext):{grams:item.portion_grams==null?null:toNumber(item.portion_grams),adjusted:false};
      const excluded=rematch&&excludeSharedItem(item.name,potContext);
      if(excluded||portion.adjusted)await recordCall("fdc",{event:"hot_pot_rematch_policy",name:item.name,modelGrams:item.portion_grams},async()=>({excluded,...portion}),value=>({text:value}));
      if(excluded){
        const candidates=historical.filter(row=>row.name===item.name&&row.portion_text===item.portion_text&&(row.portion_grams==null?item.portion_grams==null:item.portion_grams!=null&&Number(row.portion_grams)===Number(item.portion_grams))).flatMap(row=>Array.isArray(row.item_nutrition)?row.item_nutrition:[row.item_nutrition]).filter(Boolean);
        const original=prior??(candidates.length===1?candidates[0]:candidates.length?{source_ref:null,candidates}:null);
        return{post_item_id:item.id,...sharedNutrition(sharedPotKind(item.name)!,original),...(stored?.name_ja?{name_ja:stored.name_ja}:{}),portion_grams:portion.grams};
      }
      const match = await matchFood(item.name,context.caption??"",signal,{approximate:true,allowVolume:photoDrinkVolume(item.portion_text)!==null,portionText:item.portion_text,mealNames:potContext.names},foodSourceContext(context.author_locale,stored?.name_ja));
      const volume=match.reference?.source==='mext'?null:await resolveMatchedDrinkNutrition(admin,match.food,item.name,item.portion_text,portion.grams,match.unavailable,signal);
      if(volume)quantities.push({id:item.id,portion_grams:volume.grams,portion_text:volume.portionText});
      const n = volume?.scaled??scaleFoodReference(match.reference??(match.food?{source:'usda',food:match.food}:null), portion.grams, match.unavailable);
      return {
        ...(stored?.name_ja?{name_ja:stored.name_ja}:{}),resolution:match.resolution??null, post_item_id: item.id,...(rematch?{portion_grams:volume?volume.grams:portion.grams}:{}), calories: n.calories, protein_g: n.proteinG,
        carbs_g: n.carbsG, fat_g: n.fatG, fibre_g: n.fibreG, sugar_g: n.sugarG,
        sodium_mg: n.sodiumMg, micronutrients: n.micronutrients, source_ref: n.sourceRef,record_description:n.recordDescription??null,record_data_type:n.recordDataType??null, food_category: n.foodCategory ?? null,
      };
    });
    const writes=resolved.filter(row=>row!==null);
    if(writes.length){
      if(rematch&&quantities.length){for(const row of writes){if(!quantities.some(q=>q.id===row.post_item_id)&&'portion_grams' in row){const item=items.find(i=>i.id===row.post_item_id)!;quantities.push({id:item.id,portion_grams:row.portion_grams as number|null,portion_text:item.portion_text});}}}
      const {error:writeError,status:writeStatus}=quantities.length?await admin.rpc('persist_recomputed_quantities',{p_post_id:job.post_id,p_job_id:job.id,p_expected:items.map(item=>({id:item.id,name:item.name,portion_grams:item.portion_grams,portion_text:item.portion_text})),p_nutrition:writes,p_quantities:quantities}):rematch?await admin.rpc("persist_operator_rematch",{
        p_post_id:job.post_id,p_job_id:job.id,p_expected:items.map(item=>item.id),
        p_items:writes.map(row=>({...row,portion_grams:"portion_grams" in row?row.portion_grams:items.find(item=>item.id===row.post_item_id)!.portion_grams})),
      }):await admin.from("item_nutrition").upsert(writes,{onConflict:"post_item_id"});
      if(writeError)throw ioError(`recompute save: ${writeError.message}`,writeError,writeStatus);
    }
  }
  {
    const {getCurrentItems,sumNutrition}=await import('@/lib/nutrition/totals');
    const current=await getCurrentItems(admin,job.post_id,{requireNutrition:true});
    const labels=approximationLabels(current);
    const body=mealSummaryMessage(sumNutrition(current),labels,current.map(item=>({name:item.name,sourceRef:item.source_ref})));
    // Post lock, job ownership and current source refs are rechecked together.
  await flushJobTraces(admin);
    const {error:summaryError,status:summaryStatus}=await admin.rpc('refresh_owned_approximation_summary',{
      p_post_id:job.post_id,p_job_id:job.id,p_message:body,
      p_expected:current.map(item=>({id:item.id,source_ref:item.source_ref})),
    });
    if(summaryError)throw ioError('Nutrition summary could not be saved.',summaryError,summaryStatus);
  }
  await markReady(job.post_id, admin,job.id);
  await refreshOperatorSavedMeal(admin, job);
}

// #986: one transaction writes one revision, so its rows share created_at. A correction, a leftovers
// photo and a removal each write a model reply at that instant; an operator revision writes none.
// The rebuild starts from the newest operator revision after the first analysis:
// - a re-analysis (scripts/numbers/12-reanalyse.sql): every earlier row was superseded before it;
// - a re-match (11-rematch.sql): the copy written in the transaction that superseded the rows before
//   it, unless that copy holds a correction or leftovers, because the corrections that are kept are
//   replayed on top of the starting rows.
type RevisionRow={created_at:string;superseded_at?:string|null;not_eaten_grams?:unknown;not_eaten_count_text?:unknown};
type RevisionComment={author:string;created_at:string;reverted_at?:string|null};
function analysisRevision(rows:RevisionRow[],thread:RevisionComment[],first:string):string{
 const replies=new Set(thread.filter(comment=>comment.author==='model').map(comment=>comment.created_at));
 let base=first;
 for(const at of new Set(rows.map(row=>row.created_at))){
  const time=Date.parse(at);
  if(replies.has(at)||time<=Date.parse(first))continue;
  if(rows.some(row=>row.superseded_at===at)){
   const corrected=rows.some(row=>row.created_at===at&&(row.not_eaten_grams!=null||row.not_eaten_count_text!=null))
    ||thread.some(comment=>comment.author==='user'&&Date.parse(comment.created_at)<time&&(!comment.reverted_at||Date.parse(comment.reverted_at)>time));
   if(!corrected)base=at;
  }else if(rows.every(row=>Date.parse(row.created_at)>=time||(row.superseded_at!=null&&Date.parse(row.superseded_at)<time)))base=at;
 }
 return base;
}

async function rebuildRemoved(admin:SupabaseClient,job:JobRow){
 const postId=job.post_id!;
 if(job.payload.removal_rebuilt===true){await markReady(postId,admin,job.id);return;}
 // Import dynamically: ordinary corrections can use recompute to repair missing
 // nutrition, while removal replay shares the exact correction implementation.
 const {readWorkerComments}=await import('@/lib/posts/worker-comments');
 const {getCurrentItems,requireStoredNutrition,sumNutrition}=await import('@/lib/nutrition/totals');
 const current=await getCurrentItems(admin,postId,{requireNutrition:true});
 const {data:post,error:postError}=await admin.from('posts').select('user_id,removal_analysis_base').eq('id',postId).single();
 if(postError)throw ioError('Meal owner and analysis base could not be read.',postError);
 const {data:foodPhotos,error:foodError,status:foodStatus}=await photosInAttachmentScope(admin.from('post_media').select('id').eq('post_id',postId).eq('kind','photo').eq('not_eaten',false).eq('attachment_analysis_failed',false)).order('id');
 if(foodError)throw ioError('Food photos could not be read.',foodError,foodStatus);
 const foodIds=(foodPhotos??[]).map(photo=>photo.id);
 const thread=await readWorkerComments(admin,postId);
 const storedBase=post.removal_analysis_base as RemovalAnalysisBase|null;
 const revertedPhotoAnswer=job.payload.reason==='correction_reverted'&&typeof job.payload.comment_id==='string'
  &&Array.isArray(storedBase?.photo_answer_ids)&&storedBase.photo_answer_ids.includes(job.payload.comment_id);
 const freshBase=(job.payload.food_photo_removed===true||(job.payload.media_unmarked===true&&storedBase!=null)||revertedPhotoAnswer)
  ?await freshRemovalAnalysisBase(admin,postId,job,foodIds):null;
 const baseRows=freshBase??readRemovalAnalysisBase(post.removal_analysis_base,foodIds);
 let items:import('@/lib/nutrition/totals').CurrentItem[];
 if(baseRows){items=removalBaseItems(baseRows);}
 else {
 const {data:original,error:originalError,status:originalStatus}=await admin.from('post_items').select('*,item_nutrition(*)').eq('post_id',postId).eq('source','model').order('created_at').order('id');
 if(originalError)throw ioError('Original meal could not be read.',originalError,originalStatus);
 // Initial analysis inserts all its items in one transaction. Later model
 // revisions share source=model, so use the earliest revision timestamp.
 const first=thread.find(comment=>comment.author==='model')?.created_at??original?.[0]?.created_at;
 if(!first&&current.length)throw Error('Original meal revision is unavailable.');
 const base=first?analysisRevision(original??[],thread,first):first;
 items=(original??[]).filter(row=>row.created_at===base).map(row=>{
  const nutrition=Array.isArray(row.item_nutrition)?row.item_nutrition[0]:row.item_nutrition;
  if(!nutrition)throw Error('Original meal nutrition is unavailable.');
  return {...row,...requireStoredNutrition(nutrition),id:row.id,not_eaten_grams:null,not_eaten_calories:null,not_eaten_count_text:null};
 });
 }
 const comments=thread.filter(row=>row.author==='user'&&!row.reverted_at);
 const {data:photos,error:photoError,status:photoStatus}=await photosInAttachmentScope(admin.from('post_media').select('id,storage_path').eq('post_id',postId).eq('kind','photo').eq('not_eaten',true).eq('attachment_analysis_failed',false)).order('position').order('id');
 if(photoError)throw ioError('Leftovers photos could not be read.',photoError,photoStatus);
 const replayed=await replayFoodBase(admin,postId,items,comments.filter(comment=>!baseRows?.photo_answer_ids?.includes(comment.id)),photos??[],post.user_id);
 const rows=replayed.rows;items=replayed.items;
 const labels=approximationLabels(items);
 const summary=mealSummaryMessage(sumNutrition(items),labels,items.map(item=>({name:item.name,sourceRef:item.source_ref})));
 const removed=thread.find(comment=>comment.id===job.payload.comment_id);
 const message:MealSummaryMessage={code:'mealSummary',values:{...summary.values,kind:'removal',removal:job.payload.reason==='media_removed'
  ?{kind:job.payload.food_photo_removed===true?'removedFoodPhoto':job.payload.media_unmarked===true?'unmarkedLeftovers':'removedLeftovers'}
  :{kind:'removedCorrection',text:(removed?.body??'').slice(0,60)}} as MealSummaryMessage['values']};
 const checked=message.values.kind==='removal'&&message.values.removal.kind==='removedCorrection'
  ?{...message,values:{...message.values,removal:{kind:'removedCorrection',text:''}}}:message;
 if(!checkWording(formatCommentMessage(checked,tn,locale),'en').ok)throw Error('Removal reply contained unsupported wording.');
 await flushJobTraces(admin);
 const {error,status}=await admin.rpc('persist_food_removal_rebuild',{p_post_id:postId,p_job_id:job.id,p_expected:current.map(item=>item.id),p_comments:comments.map(comment=>comment.id),p_photos:(photos??[]).map(photo=>photo.id),p_items:rows.map(row=>{const matches=current.filter(item=>item.name===row.name);return {...row,supersedes:matches.length===1?matches[0].id:null};}),p_message:message,p_base:freshBase});
 if(error)throw ioError('Rebuilt meal could not be saved.',error,status);
 await markReady(postId,admin,job.id);
}
