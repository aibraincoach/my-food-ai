import {isDrinkItem} from '@/lib/intake/drinks-from-items';
import {scaledRecordMetadata as recordMetadata} from "./record-metadata";
// FDC foodNutrients are standardized per 100 units, including Branded foods;
// they are not the per-serving labelNutrients values. USDA documentation:
// https://fdc.nal.usda.gov/GBFPD_Documentation/
// Consumed values preserve nutrient order and units and carry basis="portion".
// A gram portion cannot convert a declared milliliter basis without density.
import type { FdcFood } from "./client";
import { unavailableRef, type UnavailableReason } from "./unavailable";

const ENERGY_IDS = [1008, 2047, 2048];
const PROTEIN_ID = 1003;
const FAT_ID = 1004;
const CARBS_ID = 1005;
const FIBRE_ID = 1079;
const SUGAR_IDS = [2000, 1063];
const SODIUM_ID = 1093;

const DATA_TYPE_RANK: Record<string, number> = {
  Foundation: 0,
  "Survey (FNDDS)": 0.5,
  "SR Legacy": 1,
  Branded: 2,
};

export interface ScaledNutrition {
  calories: number | null;
  proteinG: number | null;
  carbsG: number | null;
  fatG: number | null;
  fibreG: number | null;
  sugarG: number | null;
  sodiumMg: number | null;
  micronutrients: unknown[];
  sourceRef: string;
  foodCategory?: string | null;
  recordDescription: string | null;
  recordDataType: string | null;
}

function rankOf(dataType: string): number {
  return DATA_TYPE_RANK[dataType] ?? 99;
}

const QUERY_STOP = new Set(["with", "and", "the", "one", "small", "a", "an", "of", "for"]);

function queryTokens(query: string): string[] {
  return [...new Set(
    query.toLowerCase().split(/[^a-z]+/).filter((token) => token.length > 2 && !QUERY_STOP.has(token)),
  )];
}

export function nutritionBasis(food: FdcFood): "g" | "ml" | null {
  const unit = (food.servingSizeUnit ?? "").trim().toLowerCase();
  // Missing units retain the historical per-100g reference behavior.
  if (food.dataType !== "Branded" || !unit) return "g";
  if (["g","grm","gm","gram","grams","kg","mg","oz","onz","ounce","ounces"].includes(unit)) return "g";
  if (["ml","mlt","milliliter","milliliters"].includes(unit)) return "ml";
  return null;
}

export function gramBasis(food: FdcFood): boolean {
  return nutritionBasis(food) === "g";
}

function unitToGrams(value: number, unit: string): number {
  const normalized = unit.trim().toUpperCase();
  if (normalized === "MG") return value / 1000;
  if (normalized === "UG" || normalized === "\u00B5G") return value / 1000000;
  return value;
}

function energyToKcal(value: number, unit: string): number {
  const normalized = unit.trim().toUpperCase();
  if (normalized === "KJ") return value * 0.239006;
  return value;
}

function nutrientValue(
  food: Pick<FdcFood,'foodNutrients'>,
  ids: number[]
): { value: number; unit: string } | null {
  for (const id of ids) {
    const found = food.foodNutrients.find((n) => n.nutrientId === id);
    if (found) return { value: found.value, unit: found.unitName };
  }
  return null;
}

/** Exact same energy priority/unit conversion as scaleNutrition, for eligibility. */
export function kcalPer100g(food:Pick<FdcFood,'foodNutrients'>):number|null {
 const energy=nutrientValue(food,ENERGY_IDS);if(!energy||!Number.isFinite(energy.value)||energy.value<0||typeof energy.unit!=='string'||!['KCAL','KJ'].includes(energy.unit.trim().toUpperCase()))return null;
 return energyToKcal(energy.value,energy.unit);
}

// Rank FDC search hits for an item name. Data-type rank alone picked dressing
// for salad, soymilk for black coffee, and ketchup for scrambled egg (#189).
export function scoreFoodMatch(query: string, food: FdcFood): number {
  const words = queryTokens(query);
  const description = new Set(food.description.toLowerCase().split(/[^a-z]+/).filter(Boolean));
  const overlap = words.filter(word => description.has(word)).length;
  const unrequested = ["sauce", "dressing", "spread", "powder", "dried", "sweetened", "glutinous"].filter(word => description.has(word) && !words.includes(word));
  return (words.length ? overlap / words.length : 0) - unrequested.length - rankOf(food.dataType) * 0.001;
}

export function hasNutrition(food: FdcFood): boolean {
  return food.foodNutrients.some(n => [1008, 2047, 2048, 1003, 1004, 1005].includes(n.nutrientId) && Number.isFinite(n.value));
}

// #989: a record with no energy value gave "unsalted butter packet" no calories, and one with zero energy gave
// "Sambal" 0 kcal. Zero energy fits only the plain drinks that rule b of scripts/numbers/03-suspicious.sql allows.
export function energyFits(name: string, food: Pick<FdcFood,'foodNutrients'> & {foodCategory?: string}): boolean {
  const energy = nutrientValue(food, ENERGY_IDS);
  if (!energy || !Number.isFinite(energy.value) || energy.value < 0) return false;
  if (energy.value > 0) return true;
  // "Zero Sugar", "no sugar" and "sugar-free" say there is none; the word sugar in them isn't sugar in the drink.
  // Only for a drink: peanut butter or a biscuit without sugar still has calories.
  const none = name.replace(/\b(?:zero|no|without)[\s-]+calories?\b|\bcalorie[\s-]?(?:free|less)\b/gi, 'zero');
  const claim = /\b(?:zero|no|without)[\s-]+sugars?\b|\bsugar[\s-]?(?:free|less)\b/gi;
  const bare = none.replace(claim, ' ').replace(/\s+/g, ' ').trim();
  const drink = isDrinkItem({name: bare}) || Boolean(food.foodCategory && isDrinkItem({name: bare, food_category: food.foodCategory}));
  const plain = drink ? none.replace(claim, 'zero') : none;
  return /\b(water|tea|coffee|espresso|americano|diet|zero)\b/i.test(plain) && !/\b(milk|latte|cappuccino|sugar|sweet|mocha|bubble|boba)\b/i.test(plain);
}

/** A record that doesn't name the food can still be the wrong composition: thin sauce or pure oil for a cooked chilli
 * paste. `typical` is what the model says the food has per 100 g. A record that names the food is trusted. */
export function farFromTypical(name: string, food: FdcFood, typical: number | null | undefined): boolean {
  const energy = kcalPer100g(food);
  if (typeof typical !== 'number' || !(typical > 0) || energy === null) return false;
  const words = (text: string) => (text.toLowerCase().match(/[a-z]{3,}/g) ?? []).map(word => word.replace(/(?:es|s)$/, ''));
  const record = new Set(words(`${food.description} ${food.additionalDescriptions ?? ''}`)), target = words(name);
  if (target.length && target.every(word => record.has(word))) return false;
  return Math.abs(energy - typical) > 40 && (energy < typical * 0.6 || energy > typical * 1.7);
}

export function chooseBestMatch(foods: FdcFood[], query?: string): FdcFood | null {
  const eligible = foods.filter(food => gramBasis(food) && hasNutrition(food));
  if (!query?.trim()) return eligible.sort((a,b) => rankOf(a.dataType)-rankOf(b.dataType))[0] ?? null;
  const ranked = eligible.map(food => ({food,score:scoreFoodMatch(query,food)})).sort((a,b) => b.score-a.score);
  return ranked[0]?.score >= 0.66 ? ranked[0].food : null;
}

/** The record itself: USDA's number, or the table and number of any other record. */
export const foodRef = (food: Pick<FdcFood,'fdcId'|'sourceRef'>): string => food.sourceRef ?? String(food.fdcId);

export function nutritionSourceRef(food:FdcFood|null,unavailable:UnavailableReason|null=null):string {
  if(!food){
    if(!unavailable)throw new Error("An unavailable nutrition reason is required.");
    return unavailableRef(unavailable);
  }
  return food.approximation?.kind === "estimate" ? `estimate:${food.approximation.basis}` : foodRef(food);
}

// Scale one match in its declared basis only; mass and volume never convert. A null portion leaves every column
// null but still records the source match.
export function scaleNutrition(
  food: FdcFood | null,
  portionAmount: number | null,
  unavailable: UnavailableReason | null = null,
  portionUnit: "g" | "ml" = "g"
): ScaledNutrition {
  if (!food) {
    if (!unavailable) throw new Error("An unavailable nutrition reason is required.");
    return {
      calories: null,
      proteinG: null,
      carbsG: null,
      fatG: null,
      fibreG: null,
      sugarG: null,
      sodiumMg: null,
      micronutrients: [],
      sourceRef: nutritionSourceRef(food,unavailable),
      foodCategory: unavailable.foodCategory ?? null,recordDescription:null,recordDataType:null,
    };
  }
  // An estimate has no USDA id; its ref names the basis.
  const sourceRef = nutritionSourceRef(food,unavailable);
  const factor = portionAmount !== null && Number.isFinite(portionAmount) && portionAmount > 0 && nutritionBasis(food) === portionUnit
    ? portionAmount / 100 : null;
  // One current format: provenance once, retained density on each estimate entry.
  const micronutrients = [...food.foodNutrients.map((nutrient, index) => ({
    ...nutrient, value: factor === null ? null : nutrient.value * factor,
    basis: "portion" as const,
    ...(food.approximation && index === 0 ? {approximation:{...food.approximation,sourceRef}} : {}),
    ...(food.approximation?.kind === "estimate" ? {per100: nutrient.value} : {}),
  })), ...(food.nutrientMarks ?? []).map(mark => ({...mark, value: null, basis: "portion" as const}))];
  if (factor === null) {
    return {
      calories: null,
      proteinG: null,
      carbsG: null,
      fatG: null,
      fibreG: null,
      sugarG: null,
      sodiumMg: null,
      micronutrients,
      sourceRef,
      foodCategory: food.foodCategory ?? null,
      ...recordMetadata(sourceRef,food.description,food.dataType),
    };
  }
  const scale = (
    ids: number[],
    convert: (value: number, unit: string) => number
  ): number | null => {
    const found = nutrientValue(food, ids);
    if (!found) return null;
    return convert(found.value, found.unit) * factor;
  };
  const sodium = nutrientValue(food, [SODIUM_ID]);
  return {
    calories: scale(ENERGY_IDS, energyToKcal),
    proteinG: scale([PROTEIN_ID], unitToGrams),
    // USDA carbohydrate is "by difference" and can come out slightly below zero; a food never has negative carbs.
    carbsG: (carbs => carbs === null ? null : Math.max(0, carbs))(scale([CARBS_ID], unitToGrams)),
    fatG: scale([FAT_ID], unitToGrams),
    fibreG: scale([FIBRE_ID], unitToGrams),
    sugarG: scale(SUGAR_IDS, unitToGrams),
    sodiumMg:
      sodium === null
        ? null
        : sodium.unit.trim().toUpperCase() === "G"
          ? sodium.value * 1000 * factor
          : unitToGrams(sodium.value, sodium.unit) * 1000 * factor,
    micronutrients,
    sourceRef,
    foodCategory: food.foodCategory ?? null,
    ...recordMetadata(sourceRef,food.description,food.dataType),
  };
}
