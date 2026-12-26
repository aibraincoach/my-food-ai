import {mediaDualWriteEnabled} from '@/lib/media/store/write-server';
import {isDualMediaWriteFailure} from '@/lib/media/store/dual-write';
import {createMealReferenceMatcher} from '@/lib/mext/meal-match';
import {readJapaneseName} from '@/lib/mext/context';
import {recordMetadata,storedRecordMetadata} from '@/lib/fdc/record-metadata';
import {resolveWineNutrition} from './wine';
import type {WineLabel} from '@/lib/intake/wine-label';
import {resolveCocktailIngredient} from './cocktail';
import { flushJobTraces } from "@/lib/trace/batch";
import {copiedResolution,type NutritionResolution} from '@/lib/nutrition/resolution';
import {excludeSharedItem} from '@/lib/nutrition/hot-pot';
import {resolveFreshNutrition} from '@/lib/nutrition/fresh-match';
import {getCurrentItems} from '@/lib/nutrition/totals';
import { approximationLabels } from "@/lib/fdc/approximation-metadata";
import {writePendingNames,writePendingKcal,pendingNames} from './pending-items';
import { syncItemDrinks } from "@/lib/intake/sync-item-drinks";
import { sendPostPush } from "@/lib/push/send";
import { ioError } from "@/lib/worker/errors";
// One-RPC persist for a finished analysis (item 10). Inserts one
// post_items row per item (source model, mask_path, box), the matching
// item_nutrition row after an FDC lookup, the summary as the first
// post_comments row (author model), and flips the post to ready.
// Zero items is a ready post with no rows: the card reads "No food found".
import { createAdminClient } from "@/lib/supabase/admin";
import type { SupabaseClient } from "@supabase/supabase-js";
import { resolveNutritionItems } from "@/lib/fdc/resolve-items";
import { traceNutritionReuse, nutritionResolutionBudget } from "@/lib/fdc/match";
import { sumNutrition } from "@/lib/nutrition/totals";
import {
  scaleNutrition,
} from "@/lib/fdc/nutrients";
import { suggestAfterReadyIfPhoto } from "@/lib/meal-groups/suggest";
import { renderResultsCard } from "./results-card";
import type {ConsumedTotals} from "./wording";
import {mealSummaryMessage} from "@/lib/posts/comment-message";
import type { NamedPost } from "./analyze";

export async function persistAnalysis(
  admin: SupabaseClient,
  named: NamedPost,
  copiedNutrition?: Record<string, unknown>[],
  jobId?: string
): Promise<void> {
  const rows: {
    name: string;
    name_ja?:string;
    portionText: string | null;
    portionGrams: number | null;
    confidence: number | null;
    box: unknown;
    maskPath: string | null;
    wine?:WineLabel|null;
  }[] = [];
  for (const region of named.regions) {
    if (!region.item) continue;
    rows.push({
      ...(region.item.name_ja?{name_ja:region.item.name_ja}:{}),
      wine:region.item.wine,
      name: region.item.name,
      portionText: region.item.portionText,
      portionGrams: region.item.portionGrams,
      confidence: region.item.confidence,
      box: region.box,
      maskPath: region.maskPath,
    });
  }
  for (const item of named.captionOnly) {
    rows.push({
      ...(item.name_ja?{name_ja:item.name_ja}:{}),
      wine:item.wine,
      name: item.name,
      portionText: item.portionText,
      portionGrams: item.portionGrams,
      confidence: item.confidence,
      box: null,
      maskPath: null,
    });
  }
  // Complete every external lookup before changing the post. A lookup failure
  // leaves the previous analysis intact; the RPC commits the whole replacement.
  const items: {
    name: string; portion_text: string | null; portion_grams: number | null;
    box: unknown; mask_path: string | null; confidence: number | null;
    nutrition: ConsumedTotals & { fibre_g: number | null; sugar_g: number | null; sodium_mg: number | null; name_ja?:string|null; micronutrients: unknown; source_ref: string | null; food_category: string | null; resolution:NutritionResolution|null;record_description?:string|null;record_data_type?:string|null };
  }[] = [];
 await writePendingNames(admin,named.postId,pendingNames(named),jobId);
 const resolutionBudget=nutritionResolutionBudget();
  const {data:context,error:contextError,status:contextStatus}=await admin.from("posts").select("caption,author_locale").eq("id",named.postId).abortSignal(resolutionBudget).single();
  if(contextError)throw ioError("Meal context could not be read.",contextError,resolutionBudget.aborted?503:contextStatus);
  const matchFood=createMealReferenceMatcher(admin);
  const potContext={caption:context.caption??"",names:rows.map(row=>row.name),items:rows};
  const priorShared=rows.some(row=>excludeSharedItem(row.name,potContext))&&!copiedNutrition?await getCurrentItems(admin,named.postId):[];
  // A shared caption cannot attribute its amount to one of several wines.
  const wineCaption=rows.filter(row=>row.wine).length===1?context.caption??null:null;
  const resolved = await resolveNutritionItems(rows,resolutionBudget,async (row,index,signal) => {
    const copied=copiedNutrition?.[index];
    if(copied)await traceNutritionReuse(row.name,copied,"copied",typeof copied.post_item_id==="string"?copied.post_item_id:undefined);
    let grams=row.portionGrams;
    let nutrition: typeof items[number]["nutrition"];
    if(copied){
      // A retained item already has portion values and its own provenance.
      // Missing historical fields remain unknown, never an invented estimate.
      nutrition={...(readJapaneseName(copied.name_ja)?{name_ja:readJapaneseName(copied.name_ja)!}:{}),calories:copied.calories as number|null??null,
        protein_g:copied.protein_g as number|null??null,carbs_g:copied.carbs_g as number|null??null,
        fat_g:copied.fat_g as number|null??null,fibre_g:copied.fibre_g as number|null??null,
        sugar_g:copied.sugar_g as number|null??null,sodium_mg:copied.sodium_mg as number|null??null,
        ...storedRecordMetadata(copied),resolution:copiedResolution(copied.resolution),micronutrients:copied.micronutrients??[],source_ref:copied.source_ref as string|null??null,food_category:copied.food_category as string|null??null,
      };
    }else if(named.cocktail){
      const result=named.cocktail.kind==='recipe'?await resolveCocktailIngredient(admin,named.cocktail.recipe.ingredients[index],signal):{scaled:scaleNutrition(null,null,{code:'unknown_cocktail',detail:named.cocktail.name,foodCategory:'liquor and cocktails'}),grams:null,portionText:row.portionText,resolution:null,metadata:recordMetadata(null,null)};
      row.portionGrams=result.grams;row.portionText=result.portionText;
      const n=result.scaled;
      nutrition={...result.metadata,calories:n.calories,protein_g:n.proteinG,carbs_g:n.carbsG,fat_g:n.fatG,fibre_g:n.fibreG,sugar_g:n.sugarG,sodium_mg:n.sodiumMg,micronutrients:n.micronutrients,source_ref:n.sourceRef,food_category:n.foodCategory??null,resolution:result.resolution};
    }else if(row.wine){
      const result=await resolveWineNutrition(admin,row.wine,wineCaption,signal);
      row.name=result.name;row.portionGrams=result.grams;row.portionText=result.portionText;
      const n=result.scaled;
      nutrition={...result.metadata,calories:n.calories,protein_g:n.proteinG,carbs_g:n.carbsG,fat_g:n.fatG,fibre_g:n.fibreG,sugar_g:n.sugarG,sodium_mg:n.sodiumMg,micronutrients:n.micronutrients,source_ref:n.sourceRef,food_category:'wine',resolution:result.resolution};
    }else{
      const old=priorShared.filter(item=>item.name===row.name);
      const fresh=await resolveFreshNutrition(admin,row,potContext,signal,old.length===1?old[0]:null,matchFood,context.author_locale);
      nutrition=fresh.nutrition;grams=fresh.grams;
      if("portionText" in fresh)row.portionText=fresh.portionText??null;
    }
    await writePendingKcal(admin,named.postId,index,typeof nutrition.calories==='number'?nutrition.calories:null,jobId);
    return {
      name: row.name,
      portion_text: row.portionText,
      portion_grams: named.cocktail||row.wine?row.portionGrams:grams,
      box: row.box,
      mask_path: row.maskPath,
      confidence: row.confidence,
      nutrition,
    };
  });
  items.push(...resolved);
  const totals = sumNutrition(items.map(item=>({...item.nutrition,name:item.name})));
  const approximations=approximationLabels(items.map(item=>({name:item.name,...item.nutrition})));
  const summary = mealSummaryMessage(totals, approximations, items.map(item=>({name:item.name,sourceRef:item.nutrition.source_ref})));
  // Owner ruling (Nov 4, #615): a question about a meal the model could still name does not hold
  // the post back. The meal publishes with the named items; the question is kept in posts.question,
  // shown in the Home strip, and sent as the "needs a reply" push. No food found keeps the held route.
  const visibleQuestion = Boolean(named.needsInput && named.needsInput.short === "Clarification needed" && items.length > 0);
  const args = {
    p_job_id: jobId ?? null,
    p_post_id: named.postId,
    p_items: items,
    p_message: summary,
    p_needs_input: visibleQuestion ? null : named.needsInput ?? null,
  };
  const identificationArgs={...args,
    p_identify_model:named.labelNutrition?null:named.identification?.model??null,
    p_identify_host:named.labelNutrition?null:named.identification?.host??null,
    p_is_label:Boolean(named.labelNutrition),
  };
  // Saving the foods makes the meal ready, so its photo copies must be stored and checked first (#1903). When a copy
  // fails, the paid analysis is still saved, but the meal stays unpublished: the retry copies the photos and publishes
  // it without asking a model again. A meal held at a question isn't published, so it needs no copies yet.
  let copyFailure:{error:unknown}|null=null;
  if(visibleQuestion||!named.needsInput)try{await photoCopies(admin,named.postId);}catch(error){copyFailure={error};}
  // Persist the fallback fact with the same fenced analysis transaction.
  await flushJobTraces(admin);
  const published=await admin.rpc(copyFailure?"persist_analysis_unpublished":"persist_analysis_with_facts",{
    ...identificationArgs,p_question:visibleQuestion?named.needsInput:null,
    p_open_identify_failed:!named.labelNutrition&&Boolean(named.identification?.openFailed),
  });
  if(published.error)throw ioError(`persist: analysis facts transaction failed: ${published.error.message}`,published.error,published.status);
  if(copyFailure)throw copyFailure.error;
  if(visibleQuestion&&named.needsInput){
    named.questionShown=true;
    if(published.data!==true)return;
    const ready=await markReady(named.postId,admin,jobId,{notify:false,saveMeal:!named.hasNotEaten});
    if(ready)await sendPostPush(admin,named.postId,named.needsInput.question);
    return;
  }

  if (!named.needsInput) await markReady(named.postId, admin, jobId,{notify:!named.hasNotEaten,saveMeal:!named.hasNotEaten});
}

// #985: after an operator re-analysis, re-match or restore (scripts/numbers) has made the meal ready,
// its saved-meal copy takes the meal's current numbers. The database refuses any other job.
export async function refreshOperatorSavedMeal(admin: SupabaseClient, job: { id: string; post_id: string | null; payload: Record<string, unknown> }): Promise<void> {
  if (!job.post_id || !("operator" in job.payload)) return;
  const { error, status } = await admin.rpc("refresh_operator_saved_meal", { p_post_id: job.post_id, p_job_id: job.id });
  if (error) throw ioError("The saved meal could not be refreshed.", error, status);
}

/** Waits for the copies the job started, or makes them. */
export async function photoCopies(admin: SupabaseClient, postId: string): Promise<void> {
  if(mediaDualWriteEnabled()){const {ensureMirroredPostPhotos}=await import('./photo-mirror');await ensureMirroredPostPhotos(admin,postId);}
}

/** For a meal that waits for an answer: its question is saved and sent, and only its copies can still fail. The retry
 * finishes the copies and leaves the meal waiting, without a second question. False: it has been answered meanwhile. */
export async function finishQuestionCopies(admin: SupabaseClient, postId: string, jobId: string, retry: boolean): Promise<boolean> {
  const hold=async()=>{const {data,error,status}=await admin.rpc("hold_meal_question",{p_post_id:postId,p_job_id:jobId});if(error)throw ioError("The meal's question could not be kept.",error,status);return data===true;};
  try{await photoCopies(admin,postId);}catch(error){await hold();throw error;}
  return retry?hold():true;
}

// Publication clears clarification atomically with ready under the post lock. The stored card is optional:
// a render or upload failure is logged and the meal is marked ready on its nutrition anyway; the live card
// is the fallback. (An outdated card after a failed regeneration is tracked in the backlog.)
export async function markReady(postId: string, admin: SupabaseClient = createAdminClient(), jobId?:string, options: { notify?: boolean;saveMeal?:boolean;deferSuggest?: (task: () => void | Promise<void>) => void } = {}): Promise<boolean> {
  await photoCopies(admin,postId);
  await flushJobTraces(admin);
  await syncItemDrinks(admin, postId);
  let ready: boolean;
  try {
    ready = await renderResultsCard(admin, postId, jobId);
  } catch (cardError) {
    if(isDualMediaWriteFailure(cardError))throw cardError;
    console.error("results card failed; marking the meal ready without it", postId, cardError instanceof Error ? cardError.message : cardError);
    const { data, error, status } = await admin.rpc("mark_post_ready", { p_post_id: postId, p_job_id: jobId ?? null });
    if (error) throw ioError("Post readiness could not be saved.", error, status);
    ready = data === true;
  }
  if(ready&&options.saveMeal!==false){
    // The meal is already ready: a copy for Log again that can't be saved must not stop its notification (#1945).
    let failed:unknown=null;
    for(let attempt=0;attempt<3;attempt++){({error:failed}=await admin.rpc('save_ready_meal',{p_post_id:postId}));if(!failed)break;}
    if(failed)console.error('The saved meal could not be recorded.',postId,(failed as {code?:string}).code??'');
  }
  if (ready && options.notify !== false) await sendPostPush(admin, postId);
  if(ready)await scheduleSuggestAfterReady(admin,postId,options.deferSuggest);
  return ready;
}

/** Worker awaits; request handlers pass Next after() as deferSuggest (planner M). */
export async function scheduleSuggestAfterReady(admin:SupabaseClient,postId:string,deferSuggest?: (task:()=>void|Promise<void>)=>void):Promise<void>{
 const runSuggest=()=>suggestAfterReadyIfPhoto(admin,postId).catch(err=>{console.error('meal-group suggest after ready failed',postId,err instanceof Error?err.message:err);});
 if(deferSuggest){deferSuggest(runSuggest);return;}
 await runSuggest();
}
