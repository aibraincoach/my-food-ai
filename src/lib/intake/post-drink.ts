import {publishAuthoredPost} from '@/lib/posts/author-locale';
import type {Locale} from '@/i18n/locales';
import {DRINK_REFERENCES,isPlainDrinkId,drinkReferenceCaffeine} from './drink-references';
import {resolveDrinkVolumeNutrition} from '@/lib/fdc/drink-volume-nutrition';
import type { SupabaseClient } from "@supabase/supabase-js";
import { getFoodById } from "@/lib/fdc/client";
import { scaleNutrition } from "@/lib/fdc/nutrients";
import { dateInZone } from "@/lib/posts/days";
import { hydrationSoFar, type DrinkCardData } from "./hydration";
import {TEA_REFERENCES,isTeaId,teaCaffeine,type TeaId} from "./tea-references";
import { DRINK_TILES, TILE_SIZES } from "./intake";
import { renderResultsCard } from "@/lib/pipeline/results-card";

export interface DrinkInput { id: typeof DRINK_TILES[number]["id"] | TeaId; kind: "water" | "caffeine"; label: string; ml: number; caffeineMg: number }
// The client chooses kind/volume only; caffeine and labels are resolved here.
export function parseDrinkInput(body: unknown): DrinkInput | null {
  if (!body || typeof body !== "object") return null;
  const value = body as Record<string, unknown>;
  if ("tile" in value) {
    if (typeof value.tile !== "number" || !Number.isInteger(value.tile) || value.tile < 0 || value.tile >= DRINK_TILES.length) return null;
    const tile = DRINK_TILES[value.tile];
    const ml = "ml" in value ? value.ml : tile.ml;
    const size = TILE_SIZES[value.tile].find(size => size.ml === ml);
    if (!size) return null;
    if(tile.id==='tea-black'){
      const teaId=value.tea_id===undefined?'tea-black':value.tea_id;
      if(!isTeaId(teaId))return null;
      const tea=TEA_REFERENCES[teaId];
      return {id:teaId,kind:'caffeine',label:`${tea.name}, ${size.word}`,ml:size.ml,caffeineMg:teaCaffeine(teaId,size.ml)};
    }
    if(Object.hasOwn(value,'tea_id'))return null;
    return { id:tile.id,kind: tile.kind, label: `${tile.name}, ${size.word}`, ml: size.ml, caffeineMg: isPlainDrinkId(tile.id)?drinkReferenceCaffeine(tile.id,size.ml):0 };
  }
  return null;
}

export async function resolveDrinkFacts(admin:SupabaseClient,input:DrinkInput):Promise<{nutrition:Record<string,unknown>;caffeineMg:number}>{
  let nutrition: Record<string, unknown> = { calories: 0, protein_g: 0, carbs_g: 0, fat_g: 0, fibre_g: 0, sugar_g: 0, sodium_mg: 0,
    micronutrients: [{ nutrientId: 1051, nutrientName: "Water", unitName: "G", value: input.ml, basis: "portion" }], source_ref: "user:drink-tile",record_description:null,record_data_type:null };
  let caffeineMg=input.caffeineMg;
  if(isTeaId(input.id)){
    const reference=TEA_REFERENCES[input.id],food=await getFoodById(admin,reference.fdcId);
    if(food.description!==reference.description)throw new Error('Tea reference identity changed.');
    const caffeine=food.foodNutrients.find(row=>row.nutrientId===1057);
    if(!caffeine||!Number.isFinite(caffeine.value)||caffeine.value<0)throw new Error('Tea caffeine is not available.');
    const n=scaleNutrition(food,input.ml*reference.gramsPerMl);
    caffeineMg=caffeine.value*input.ml*reference.gramsPerMl/100;
    nutrition={calories:n.calories,protein_g:n.proteinG,carbs_g:n.carbsG,fat_g:n.fatG,fibre_g:n.fibreG,sugar_g:n.sugarG,sodium_mg:n.sodiumMg,micronutrients:n.micronutrients,source_ref:n.sourceRef,record_description:n.recordDescription??null,record_data_type:n.recordDataType??null,food_category:n.foodCategory??null};
  }else if (input.kind === "caffeine") {
    if(!isPlainDrinkId(input.id))throw Error('Unknown drink reference.');
    const reference=DRINK_REFERENCES[input.id];
    const food=await getFoodById(admin,reference.fdcId,undefined,{requireDeclaredPortions:true});
    if(food.description!==reference.description||!food.declaredPortions?.some(p=>p.unit===reference.portion.unit&&p.amount===reference.portion.amount&&p.gramWeight===reference.portion.gramWeight&&p.description===reference.portion.description))throw Error('Drink reference has no verified volume portion.');
    const result=await resolveDrinkVolumeNutrition(admin,food,input.ml);
    if(result.grams===null)throw Error('Drink reference has no verified volume portion.');
    const caffeine=food.foodNutrients.find(n=>n.nutrientId===1057);
    if(caffeine?.value!==reference.caffeinePer100g)throw Error('Drink caffeine reference changed.');
    caffeineMg=drinkReferenceCaffeine(input.id,input.ml);
    const n=result.scaled;
    nutrition={calories:n.calories,protein_g:n.proteinG,carbs_g:n.carbsG,fat_g:n.fatG,fibre_g:n.fibreG,sugar_g:n.sugarG,sodium_mg:n.sodiumMg,
      micronutrients:[...n.micronutrients.filter(row=>(row as {nutrientId?:number}).nutrientId!==1057),{nutrientId:1057,nutrientName:'Caffeine',unitName:'MG',value:caffeineMg,basis:'portion'}],source_ref:n.sourceRef,record_description:n.recordDescription,record_data_type:n.recordDataType,food_category:n.foodCategory??null};
  }
  return {nutrition,caffeineMg};
}

export async function postDrink(admin: SupabaseClient, userId: string, input: DrinkInput, tz: string, operation:{id:string;key:string;eatenAt:string},authorLocale:Locale): Promise<{ postId: string; drink: DrinkCardData | null }> {
  const eatenAt = operation.eatenAt;
  const {nutrition,caffeineMg}=await resolveDrinkFacts(admin,input);
  const { data, error } = await publishAuthoredPost(admin,'drink', { p_operation_id:operation.id,p_request_key:operation.key,p_user_id: userId, p_eaten_at: eatenAt,
    p_kind: input.kind, p_ml: input.ml, p_label: input.label, p_caffeine_mg: caffeineMg, p_nutrition: {...nutrition,portion_unit:"ml"},p_render_zone:tz },authorLocale);
  if(error)throw Object.assign(new Error("The drink could not be saved."),{code:error.code});
  if(typeof data!=="string")throw new Error("The drink could not be confirmed.");
  const postId = data;
  const zone = tz;
  let drink: DrinkCardData | null = null;
  try {
  const hydration = await hydrationSoFar(admin, userId, dateInZone(eatenAt, zone), zone, eatenAt);
  drink = { ...hydration, dayCaffeineMg: hydration.caffeineMg,
    ml: input.ml, label: input.label, caffeineMg };
  // The committed post remains readable with its live card if optional PNG rendering fails.
  await renderResultsCard(admin, postId, undefined, drink);
  } catch {
    // Do not turn a committed drink into a failed POST; the live card retries the read.
    console.error("Drink hydration/card rendering failed.", { postId });
  }
  return { postId, drink };
}
