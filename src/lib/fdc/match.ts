import {estimateFood} from './estimate';
import{preparedReferenceRefusal,asEatenTarget,sameReferenceState}from'./prepared-reference';
import {abortSignals} from '@/lib/cancellation';
import {resolutionBudgetError} from "./resolution-budget";
import {isDrinkItem} from '@/lib/intake/drinks-from-items';
import {selectedResolution,type NutritionResolution} from '@/lib/nutrition/resolution';
import type {PotContext} from '../nutrition/hot-pot';
import {mextFoodNumber,mextSourceRef} from '../mext/record';
import type {MextStep} from '../mext/match';
import type { SupabaseClient } from "@supabase/supabase-js";
import { searchFoods, type FdcFood } from "./client";
import { excludedComponents } from "./exclusions";
import { energyFits, gramBasis, nutritionBasis, hasNutrition } from "./nutrients";
import { createResponse, MetaApiError } from "@/lib/meta/client";
import { recordCall } from "@/lib/trace/record";
import { nutritionBudgetMs, NUTRITION_MAX_MS } from "@/lib/worker/budget";
import { readResolution } from "@/lib/nutrition/resolution";
import { FOOD_MATCH_VERSION } from "./version";
import { closestGenericFood,closestReferenceEligible,isGenericReference } from "./approximate";
import { referenceProteinMismatch } from "./protein-reference";
import { checkRecord,recordContradicts } from "./record-kind";
import { type UnavailableReason } from "./unavailable";

export const NUTRITION_RESOLUTION_MS = NUTRITION_MAX_MS;
export const nutritionResolutionBudget = () => abortSignals.timeout(nutritionBudgetMs());

export type MatchChoice = { id: number | null; query: string | null; query_food?: string | null; reason: string };
export type MatchDependencies = { allowVolume?:boolean; search: (query: string) => Promise<FdcFood[]>; choose: (name: string, caption: string, foods: FdcFood[], retry: boolean, currentQuery: string, searchesRemaining: number) => Promise<MatchChoice> };

const MATCH_INSTRUCTIONS = `For thin-sliced pork for shabu/hot pot/sukiyaki, prefer a lean raw loin or leg reference; do not substitute pork belly unless the caption names it. For thin beef, exclude plate/short-plate/belly unless the caption names that cut.\nSelect a USDA nutrition reference for the ONE target food and its preparation. The caption supplies context; other foods in it are not part of this item's search or portion.
Prefer a compatible generic Foundation, Survey (FNDDS), or SR Legacy record. These are food references, not exact recipe or origin certificates: a collection setting such as restaurant and unspecified variety alone do not disqualify an otherwise compatible reference. A geographic descriptor can be omitted ONLY when the record is the same generic food and preparation; it cannot justify choosing a different regional recipe that merely shares ingredients. The absence of a topping word from a generic or NFS whole-dish description is not an explicit exclusion; judge the whole-dish category and known composition. This does not permit using a single ingredient for a combination of different foods. A generic or NFS whole-dish record is acceptable only as a broader version of the target, with compatible known ingredients, cooking process and physical form (mixed versus assembled, raw versus cooked, and coated versus uncoated matter); state that it is a generic reference in the reason. Do not require the culinary name to appear verbatim.
Branded data is a fallback for the same plain food/preparation when no compatible generic record exists. An unknown manufacturer alone does not invalidate a retail record for a common whole dish when its label explicitly covers every known substantial component and preparation, with no incompatible additions or exclusions. A complete compatible retail label is preferable to an incompatible generic base; do not require a nonexistent unbranded record or confirmed manufacturer for that fallback. Distinguish this retail composition label from an unrelated restaurant's identifiable proprietary recipe. Do not require a brand merely because a record was collected in a restaurant; reject identifiable proprietary recipes or extra ingredients not supported by the meal. A named chain or manufacturer recipe is not merely a collection setting, and SR Legacy classification does not make it unbranded. Before treating an unrelated named-chain recipe as a proxy, reject it and use the one improved search for an unbranded whole-food reference with compatible components.
Reject a different food category, a different named species, incompatible preparation, a condiment in place of its dish, or an isolated topping in place of a compound dish. Prefer a whole-dish reference that includes its main components. Do not treat ingredient overlap as recipe compatibility. A combination of different foods cannot be represented by just one member applied to the entire combined portion. Account for every named substantial component of the target: a base missing its named additions is not the whole dish. An explicit exclusion in a reference (no/without a component) conflicts with that component in the target; do not silently drop it or treat the omission as harmless recipe variation. For an assembled or mixed dish, explain how the selected whole-dish reference covers the known main components, rather than listing only the compatible subset. Never invent nutrients or assume a mass-to-volume density. Return null if all candidates are incompatible.
When searches_remaining is positive and no candidate is compatible, propose ONE distinct, short English search for the target food alone. Translate culinary names into the base food and preparation used in USDA records; omit portion adjectives, geographic descriptors and other meal foods. USDA uses 'coated' for batter/breading: retain the coating and cooking process rather than searching only the bare ingredient. Use the rejected candidate descriptions and categories to diagnose the retrieval failure. If a culinary subtype retrieves only other foods or incompatible compound recipes, search its broader compatible food category with the target preparation instead; the database may index the plain food under that category rather than the subtype. Do not merely remove the preparation and repeat the same subtype noun that dominates the rejected results. The new query must differ from current_query. Also return query_food: the ONE English food-category noun in that query that every hit must contain. For an assembled or mixed dish, require the WHOLE-DISH category, not an isolated filling, topping or ingredient; otherwise the search can never retrieve an appropriate whole-dish reference. For a prepared single ingredient use its base food noun. Do not require a cooking process, geographic descriptor or untranslated culinary word. When searches_remaining is zero return no further query. Previously supplied candidates remain eligible; reconsider them using the same compatibility rules.
Return only an id from the supplied candidates or null, a new query or null, query_food (null when query is null), and a specific reason.`;

// Item names are food text, not USDA query syntax. Model punctuation must not
// turn an otherwise valid item into an unmatched-parenthesis HTTP 400.
export function foodSearchQuery(value: string): string {
  return value.replace(/\b(breaded|battered|breading)\b/gi,"coated").replace(/[^\p{L}\p{N}\s]/gu," ").replace(/\s+/g," ").trim().slice(0,240);
}

export function requiredFoodSearchQuery(value: string, food: string): string {
  const query=foodSearchQuery(value),required=foodSearchQuery(food).toLowerCase();
  const words=query.split(" ");
  if(!required||required.includes(" ")||!words.some(word=>word.toLowerCase()===required))throw new MetaApiError(502,"Food search omitted its required food term.");
  return words.map(word=>word.toLowerCase()===required?`+${word}`:word).join(" ");
}

// Spark counts internal reasoning against max_output_tokens, before emitting schema JSON.
// Thirty-candidate real decisions frequently need 2–4K reasoning tokens.
// Start at 4096 to avoid paying for a truncated 2048 call before escalating.
const MATCH_OUTPUT_TOKENS = [4096, 8192] as const;

async function choose(name: string, caption: string, foods: FdcFood[], retry: boolean, signal?:AbortSignal, currentQuery = name, searchesRemaining = 2,rejectedReasons?:string): Promise<MatchChoice> {
  let result: Awaited<ReturnType<typeof createResponse>> | undefined;
  for (const maxOutputTokens of MATCH_OUTPUT_TOKENS) {
    if (signal?.aborted) throw resolutionBudgetError();
    result = await createResponse({model:"muse-spark-1.3",reasoning:{effort:"low"},instructions:MATCH_INSTRUCTIONS,input:[{role:"user",content:[{type:"input_text",text:JSON.stringify({name,caption,retry,...(rejectedReasons?{rejected_reasons:rejectedReasons}:{}),current_query:currentQuery,searches_remaining:searchesRemaining,candidates:foods.map(f=>({id:f.fdcId,description:f.description,additionalDescriptions:f.additionalDescriptions,dataType:f.dataType,category:f.foodCategory,brand:f.brandOwner,unit:f.servingSizeUnit??"g"}))})}]}],text:{format:{type:"json_schema",name:"search_query",strict:true,schema:{type:"object",additionalProperties:false,properties:{id:{type:["integer","null"]},query:{type:["string","null"]},query_food:{type:["string","null"],description:"Whole-dish category for an assembled or mixed food, otherwise its base food; one English word present in query, or null when query is null"},reason:{type:"string"}},required:["id","query","query_food","reason"]}}},max_output_tokens:maxOutputTokens},{signal});
    if (result.status!=="incomplete" || result.refusal) break;
  }
  if(!result||result.status!=="completed"||!result.outputText||result.refusal)throw new MetaApiError(502,"Food match decision did not complete.");
  let parsed:unknown;
  try { parsed=JSON.parse(result.outputText); } catch { throw new MetaApiError(502,"Food match decision was invalid."); }
  if(typeof parsed!=="object"||parsed===null||Array.isArray(parsed))throw new MetaApiError(502,"Food match decision was invalid.");
  const value=parsed as MatchChoice;
  if((value.id!==null&&(!Number.isSafeInteger(value.id)||!foods.some(f=>f.fdcId===value.id)))||(value.query!==null&&typeof value.query!=="string")||typeof value.reason!=="string")throw new MetaApiError(502,"Food match decision was invalid.");
  if(value.query!==null){if(typeof value.query_food!=="string")throw new MetaApiError(502,"Food search omitted its required food term.");requiredFoodSearchQuery(value.query,value.query_food);}
  return value;
}

// At most three searches: the name and distinct refinements, with a base-food fallback. A valid rejection stays unknown; provider errors remain retryable errors.
export async function matchFood(name: string, caption: string, dependencies: MatchDependencies, signal?:AbortSignal, context?:PotContext & {portionText?:string|null},control:{initialQuery?:string;maxSearches?:number;eligible?:(food:FdcFood)=>boolean}={}): Promise<{food:FdcFood|null; reason:string; searches:number; baseFood:string|null}> {
  let query=control.initialQuery??foodSearchQuery(name);
  const maxSearches=control.maxSearches??3;
  if(!Number.isInteger(maxSearches)||maxSearches<1||maxSearches>3)throw Error("Invalid food search bound.");
  let baseQuery:string|null=null;
  if(!query)return {food:null,reason:"The item has no searchable food name.",searches:0,baseFood:null};
  const eligible=new Map<number,FdcFood>();
  const compatibility={caption,names:[name],...context};
  const rejected=new Set<string>();
  const reason=(text:string)=>rejected.size?text+" "+[...rejected].join("; "):text;
  const searched=new Set<string>();
  for(let attempt=0;attempt<maxSearches;attempt++){
    if(signal?.aborted)throw resolutionBudgetError();
    searched.add(query.toLowerCase());
    for(const food of await dependencies.search(query)){
      if(control.eligible&&!control.eligible(food))continue;
      const refusal=preparedReferenceRefusal(name,food,compatibility.portionText);if(refusal){rejected.add('prepared-reference:'+refusal);continue;}
      if(asEatenTarget(name,compatibility.portionText)&&!sameReferenceState(name,[food.description,food.householdServingFullText,food.foodCategory].filter(Boolean).join(' '),compatibility.portionText)){rejected.add('prepared-reference:state');continue;}
      for(const rule of checkRecord(name,{description:food.description,category:food.foodCategory},compatibility).strong)if(rule.startsWith("hot-pot:"))rejected.add(rule);
      if((gramBasis(food)||(dependencies.allowVolume&&nutritionBasis(food)==='ml'&&isDrinkItem({name,food_category:food.foodCategory})))&&hasNutrition(food)&&energyFits(name,food)&&!eligible.has(food.fdcId)&&!excludedComponents(food.description,`${name} ${caption}`).length&&!referenceProteinMismatch(name,food.description)&&!recordContradicts(name,food,compatibility))eligible.set(food.fdcId,food);
    }
    const allCandidates=[...eligible.values()],ordinary=allCandidates.filter(food=>['Foundation','SR Legacy','Survey (FNDDS)'].includes(food.dataType));
    // Exact selection prefers compatible ordinary references; one guarded closest path follows only after refusal.
    const candidates=asEatenTarget(name,compatibility.portionText)&&ordinary.length?ordinary:allCandidates;
    const decision=await dependencies.choose(name,caption,candidates,attempt>0,query,maxSearches-1-attempt);
    let food=decision.id===null?null:candidates.find(f=>f.fdcId===decision.id)??null;
    if(decision.id!==null&&!food)throw new Error("Food decision selected an ineligible candidate.");
    if(food&&(referenceProteinMismatch(name,food.description)||preparedReferenceRefusal(name,food,compatibility.portionText)))food=null;
    if(food)return {food,reason:reason(decision.reason),searches:attempt+1,baseFood:baseQuery??query};
    const improved=decision.query?(decision.query_food?requiredFoodSearchQuery(decision.query,decision.query_food):foodSearchQuery(decision.query)):null;
    // Retain the first category if the next decision has no distinct refinement.
    if(attempt===0&&decision.query_food)baseQuery=foodSearchQuery(decision.query_food);
    const next=[improved,...(attempt>0?[baseQuery]:[])].find(candidate=>candidate&&!searched.has(candidate.toLowerCase()));
    if(attempt===maxSearches-1||!next)return {food:null,reason:reason(decision.reason),searches:attempt+1,baseFood:baseQuery??query};
    query=next;
  }
  throw new Error("Unreachable match state.");
}

async function estimateAfterRefusal(name:string,caption:string,reason:string,signal:AbortSignal,portionText?:string|null):Promise<{food:FdcFood|null;unavailable:UnavailableReason|null}>{
 try{
  const food=await estimateFood(name,caption,signal,portionText);
  return food?{food,unavailable:null}:{food:null,unavailable:{code:'not_food',detail:reason}};
 }catch(error){
  const rejected=error as {noEstimate?:boolean;reason?:'no_caffeine';foodCategory?:string};
  if(!rejected?.noEstimate)throw error;
  return {food:null,unavailable:rejected.reason==='no_caffeine'
   ?{code:'no_caffeine',detail:'',foodCategory:rejected.foodCategory}
   :{code:'no_estimate',detail:reason}};
 }
}

// The food, or why there is none: the reason travels with the item (issue #575).
export async function resolveFoodMatchDetailed(admin:SupabaseClient,name:string,caption="",signal:AbortSignal=nutritionResolutionBudget(),options:{approximate?:boolean;allowVolume?:boolean;portionText?:string|null;mealNames?:readonly string[];sourceSteps?:MextStep[]}={}):Promise<{food:FdcFood|null;unavailable:UnavailableReason|null;resolution?:NutritionResolution|null}>{
  try {
    const searched=new Set<string>(),context={caption,names:options.mealNames??[name],portionText:options.portionText};
    const search=(query:string)=>{searched.add(foodSearchQuery(query).toLowerCase());return searchFoods(admin,query,signal);};
    const result=await recordCall("fdc",{event:"food_resolution",name,matcherVersion:FOOD_MATCH_VERSION},()=>matchFood(name,caption,{allowVolume:options.allowVolume,search,choose:(item,context,foods,retry,query,remaining)=>choose(item,context,foods,retry,signal,query,remaining)},signal,{caption,names:options.mealNames??[name],portionText:options.portionText}),r=>({text:{source:r.food?"selected":"unavailable",reason:r.reason,searches:r.searches,...(options.sourceSteps?{mextSteps:options.sourceSteps}:{})},fdcId:r.food?.fdcId??null}));
    if(result.food)return {food:result.food,unavailable:null,resolution:selectedResolution(name,String(result.food.fdcId))};
    if(!options.approximate)return {food:null,unavailable:{code:'no_match',detail:result.reason}};
    const baseQuery=result.baseFood??foodSearchQuery(name);
    if(!baseQuery)return {food:null,unavailable:{code:'no_match',detail:result.reason}};
    searched.add(foodSearchQuery(baseQuery).toLowerCase());
    const closest=baseQuery?await closestGenericFood(admin,name,caption,baseQuery,signal,context):{food:null,reason:result.reason};
    if(closest.food&&closestReferenceEligible(name,closest.food,context))return {food:closest.food,unavailable:null};
    // The existing search_query mechanism proposes a distinct query, with one
    // search left. A repeat/null ends searching and enters the bounded estimate.
    const refinement=await choose(name,caption,[],true,signal,baseQuery,1,closest.reason);
    const retryQuery=refinement.query?(refinement.query_food?requiredFoodSearchQuery(refinement.query,refinement.query_food):foodSearchQuery(refinement.query)):null;
    if(!retryQuery||searched.has(foodSearchQuery(retryQuery).toLowerCase()))return estimateAfterRefusal(name,caption,closest.reason,signal,options.portionText);
    const retry=await recordCall('fdc',{event:'food_resolution_retry',name,query:retryQuery,matcherVersion:FOOD_MATCH_VERSION},()=>matchFood(name,caption,{allowVolume:options.allowVolume,search,choose:(item,meal,foods,_again,query,remaining)=>choose(item,meal,foods,true,signal,query,remaining,closest.reason)},signal,context,{initialQuery:retryQuery,maxSearches:1,eligible:food=>isGenericReference(food)&&closestReferenceEligible(name,food,context)}),r=>({text:{source:r.food?'selected':'unavailable',reason:r.reason,searches:r.searches},fdcId:r.food?.fdcId??null}));
    if(retry.food)return {food:{...retry.food,approximation:{kind:'closest',basis:retry.food.description}},unavailable:null};
    return estimateAfterRefusal(name,caption,retry.reason,signal,options.portionText);
  } catch(error) {
    if(signal.aborted)throw resolutionBudgetError();
    throw error;
  }
}
export async function resolveFoodMatch(admin:SupabaseClient,name:string,caption="",signal:AbortSignal=nutritionResolutionBudget(),options:{approximate?:boolean;allowVolume?:boolean;portionText?:string|null;mealNames?:readonly string[];sourceSteps?:MextStep[]}={}):Promise<FdcFood|null>{
  return (await resolveFoodMatchDetailed(admin,name,caption,signal,options)).food;
}

export async function traceNutritionReuse<T extends {source_ref?:unknown;resolution?:unknown}>(name:string,nutrition:T,source:string,sourceItem?:string){
  const mext=mextFoodNumber(nutrition.source_ref);
  if(mext!==null){
    await recordCall('mext',{event:'nutrition_reuse',name,source,sourceItem:sourceItem??null,...(source==='copied'&&readResolution(nutrition.resolution)?.matcherVersion===FOOD_MATCH_VERSION?{matcherVersion:FOOD_MATCH_VERSION}:{})},async()=>nutrition,n=>({text:{source,source_ref:n.source_ref??null},referenceRef:mextSourceRef(mext)}),{model:null,host:'postgres'});
    return;
  }
  await recordCall("fdc",{event:"nutrition_reuse",name,source,sourceItem:sourceItem??null,...(source==="copied"&&readResolution(nutrition.resolution)?.matcherVersion===FOOD_MATCH_VERSION?{matcherVersion:FOOD_MATCH_VERSION}:{})},async()=>nutrition,n=>({text:{source,source_ref:n.source_ref??null},fdcId:Number(n.source_ref)||null}));
}
