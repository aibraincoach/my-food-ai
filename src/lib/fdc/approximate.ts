import {isDrinkItem} from '@/lib/intake/drinks-from-items';
import {photoDrinkVolume} from '@/lib/intake/drink-volume';
import {hasMainComponents,validMainComponents} from './main-components';
import {resolutionBudgetError} from "./resolution-budget";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { FdcFood } from "./client";
import { searchReferenceFoods } from "@/lib/foods/reference";
import { isGenericReference } from "./generic";
import { energyFits, farFromTypical, foodRef, kcalPer100g, gramBasis, hasNutrition } from "./nutrients";
import { createResponse, MetaApiError } from "@/lib/meta/client";
import { recordCall, tracedFood } from "@/lib/trace/record";
import { excludedComponents } from "./exclusions";
import { referenceProteinMismatch } from "./protein-reference";
import { nameKinds,recordKind,recordContradicts } from "./record-kind";
import {preparedKind,preparedReferenceRefusal,sameReferenceState}from'./prepared-reference';
import type{PotContext}from'../nutrition/hot-pot';

const OUTPUT_TOKENS = [4096, 8192] as const;

const CLOSEST_INSTRUCTIONS = `The exact preparation of a food is not in the food tables. Pick the ONE candidate that is the closest generic version of the target food, only when it is the same kind of food and the same as-eaten state (cooked/prepared versus raw/dry), even if the cooking method or a seasoning differs (for example boiled pasta for a fried pasta snack). For a single-ingredient target prefer the plain food; for a mixed dish require its main components rather than an isolated base. Reject a candidate that is a different kind of food (seafood, vegetable, dessert for a pasta, and so on) or that adds substantial ingredients the target does not have (cheese, meat, sauce). Judge what the food is normally made with, not only its name. First give typical_kcal: the calories 100 g of the target usually has as eaten, from what you know of the food and not from the candidates. Each candidate shows its own calories for 100 g (kcal). A record far from that is a different composition, usually with or without the oil, coconut milk, nuts or sugar the food is made with, so do not pick it: a chilli paste fried in oil is neither a watery chilli sauce nor pure chilli oil. In main_components, list every ingredient that supplies about a fifth or more of the TARGET dish's calories, at most 3. Name the target ingredients independently of the candidates: laksa needs noodles and coconut milk, chicken noodle soup needs chicken and noodles; a single-ingredient food names one component. Never omit a major component to fit a candidate. Return id null when no candidate covers the target. The reason must say how the chosen record differs from the target.`;

async function choose(name: string, caption: string, found: FdcFood[], signal?: AbortSignal): Promise<{ id: string | null; reason: string; main_components?: unknown; typical_kcal?: number | null }> {
  let result: Awaited<ReturnType<typeof createResponse>> | undefined;
  for (const maxOutputTokens of OUTPUT_TOKENS) {
    if (signal?.aborted) throw resolutionBudgetError();
    result = await createResponse({ model: "muse-spark-1.3", reasoning: { effort: "low" }, instructions: CLOSEST_INSTRUCTIONS,
      input: [{ role: "user", content: [{ type: "input_text", text: JSON.stringify({ name, caption, candidates: found.map(f => ({ id: foodRef(f), description: f.description, additionalDescriptions: f.additionalDescriptions, dataType: f.dataType, category: f.foodCategory, kcal: kcalPer100g(f) })) }) }] }],
      text: { format: { type: "json_schema", name: "closest_food", strict: true, schema: { type: "object", additionalProperties: false, properties: { typical_kcal: { type: ["number", "null"] }, id: { type: ["string", "null"] }, reason: { type: "string" }, main_components: {type:"array",items:{type:"string"}} }, required: ["typical_kcal", "id", "reason", "main_components"] } } },
      max_output_tokens: maxOutputTokens }, { signal });
    if (result.status !== "incomplete" || result.refusal) break;
  }
  if (!result || result.status !== "completed" || !result.outputText || result.refusal) throw new MetaApiError(502, "Closest-food decision did not complete.");
  let parsed: unknown;
  try { parsed = JSON.parse(result.outputText); } catch { throw new MetaApiError(502, "Closest-food decision was invalid."); }
  const value = parsed as { id?: unknown; reason?: unknown; main_components?: unknown; typical_kcal?: number | null };
  if (typeof parsed !== "object" || parsed === null || (value.id !== null && typeof value.id !== "string") || typeof value.reason !== "string") throw new MetaApiError(502, "Closest-food decision was invalid.");
  return value as { id: string | null; reason: string; main_components?: unknown; typical_kcal?: number | null };
}

// Searches the bare food noun among generic records and accepts the closest one, labelled with its name.
// A rejected reference retains its reason for the item and meal comment.
export async function closestGenericFood(admin: SupabaseClient, name: string, caption: string, baseFood: string, signal?: AbortSignal,context?:PotContext & {portionText?:string|null}, japaneseName?:string|null): Promise<{food: FdcFood | null; reason: string; mainComponents?: string[]}> {
  const result=await recordCall("fdc", { event: "food_approximation", name, query: baseFood }, async () => {
    if (signal?.aborted) throw resolutionBudgetError();
    const rejected=new Set<string>();
    const found = (await searchReferenceFoods(admin, baseFood, signal, japaneseName)).filter(f => isGenericReference(f) && gramBasis(f) && hasNutrition(f) && energyFits(name, f) && !excludedComponents(f.description, `${name} ${caption}`).length && !referenceProteinMismatch(name, f.description) && (()=>{const refusal=closestReferenceRefusal(name,f,context);if(refusal)rejected.add(refusal);return refusal===null;})()).slice(0, 30);
    if (!found.length) return {food:null,reason:`No eligible generic reference: ${[...rejected].join('; ')||'no candidates'}`};
    const decision = await choose(name, caption, found, signal);
    if (!validMainComponents(decision.main_components)) return {food:null,reason:'components: target components missing or invalid.'};
    const mainComponents=decision.main_components;
    if (decision.id === null) return {food:null,reason:decision.reason,mainComponents};
    const food = found.find(f => foodRef(f) === decision.id);
    if (!food) throw new Error("Closest-food decision selected an ineligible candidate.");
    if (farFromTypical(name,food,decision.typical_kcal)) return {food:null,reason:'composition: calories far from what this food usually has.',mainComponents};
    if (!hasMainComponents(food,mainComponents)) return {food:null,reason:'components: candidate does not contain every main target component.',mainComponents};
    // Validate the selected object again, not merely the offered candidate ids.
    if(!closestReferenceEligible(name,food,context))return{food:null,reason:'Closest reference failed food/state/density checks.'};
    return {food:{ ...food, approximation: { kind: "closest" as const, basis: food.description } },reason:decision.reason,mainComponents};
  }, result => ({ text: { source: result.food ? "closest" : "unavailable", basis: result.food?.description ?? null, reason:result.reason,main_components:result.mainComponents??[] }, ...tracedFood(result.food) }));
  return result;
}

/** A drink given by volume needs a record that says what a volume weighs. Of the published tables only USDA's do. */
export const volumeUnknown=(name:string,food:FdcFood,portionText?:string|null):boolean=>Boolean(food.sourceRef)&&photoDrinkVolume(portionText)!==null&&isDrinkItem({name,food_category:food.foodCategory});

// Known kind contradictions are app fences; the unchanged closest chooser must
// also judge semantic food identity where a culinary noun has no classifier.
export function closestReferenceRefusal(name:string,food:FdcFood,context?:PotContext & {portionText?:string|null}):string|null{
 const target=nameKinds(name),candidate=nameKinds(food.description),kind=recordKind(food.description,food.foodCategory);
 if(kind)candidate.add(kind);
 const sameKind=preparedKind(name)!==null||!target.size||!candidate.size||[...target].some(value=>candidate.has(value));
 if(!sameKind)return'kind';
 if(volumeUnknown(name,food,context?.portionText))return'volume';
 if(referenceProteinMismatch(name,food.description))return'protein';
 if(excludedComponents(food.description,`${name} ${context?.caption??''}`).length)return'excluded-component';
 const refusal=preparedReferenceRefusal(name,food,context?.portionText);if(refusal)return refusal;
 if(!sameReferenceState(name,[food.description,food.householdServingFullText,food.foodCategory].filter(Boolean).join(' '),context?.portionText))return'state';
 return recordContradicts(name,food,context)?'record-contradiction':null;
}
export function closestReferenceEligible(name:string,food:FdcFood,context?:PotContext & {portionText?:string|null}):boolean{return closestReferenceRefusal(name,food,context)===null;}
