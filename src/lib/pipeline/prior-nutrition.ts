import {MACRO_NUTRIENT_IDS} from '../nutrition/totals';
import {mextFoodNumber} from '../mext/record';
import {foodApproximation} from '@/lib/fdc/approximation-metadata';
import {resolutionTrusted} from '@/lib/nutrition/resolution';

type PriorItem={name:string;item_nutrition:unknown};
// The food row is authoritative. Historical meals without these facts remain hints;
// trace retention never changes whether a new meal can reuse verified nutrition.
export function priorNutritionTrusted(items:readonly PriorItem[]):boolean {
 return items.length>0&&items.every(item=>{
  const raw=Array.isArray(item.item_nutrition)?item.item_nutrition[0]:item.item_nutrition;
  const row=raw&&typeof raw==='object'&&!Array.isArray(raw)?raw as Record<string,unknown>:null;
  return Boolean(row&&!foodApproximation(row)&&['calories','protein_g','carbs_g','fat_g'].every(key=>typeof row[key]==='number'&&Number.isFinite(row[key])&&(row[key] as number)>=0||mextFoodNumber(row.source_ref)!==null&&row[key]===null&&Array.isArray(row.micronutrients)&&row.micronutrients.some(n=>n&&typeof n==='object'&&n.nutrientId===MACRO_NUTRIENT_IDS[key as keyof typeof MACRO_NUTRIENT_IDS]&&n.value===null&&n.marker==='trace'))
   &&resolutionTrusted(row.resolution,item.name,row.source_ref));
 });
}
