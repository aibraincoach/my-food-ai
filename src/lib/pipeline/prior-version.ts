import {FOOD_MATCH_VERSION} from '@/lib/fdc/version';
import {nutritionUnavailable} from '@/lib/nutrition/available';
import {readResolution} from '@/lib/nutrition/resolution';

// A prior carries its stored facts; no transient version stamp can certify it.
export function certifiedPriorNutrition(rows:Record<string,unknown>[]|undefined):boolean {
 return Boolean(rows?.length)&&rows!.every(row=>{
  const resolution=readResolution(row.resolution);
  return resolution?.matcherVersion===FOOD_MATCH_VERSION&&resolution.reference===row.source_ref&&!nutritionUnavailable(row);
 });
}
