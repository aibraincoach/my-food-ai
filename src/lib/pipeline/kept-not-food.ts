import {unavailableRef} from '@/lib/fdc/unavailable';
import type {NeedsInput} from './needs-input';

// #1827: the sentence the meal page shows for this item comes from source_ref
// code 'not_food' (messages modelNotFood); the detail is stored model data.
export const NOT_FOOD_DETAIL = 'The model did not treat this as a food.';

/** After the person answers a "No food found" question on a typed entry and the
 * model still finds no food, or answers a typed entry and the model returns no
 * items and no question at all, the typed words are saved as one item with no
 * nutrition (the existing model-not-food line) instead of holding the meal on a
 * second question or leaving it empty. Photo entries are untouched. Returns null
 * when the existing behaviour must run: the meal already has items, the entry
 * has a photo, or there are no typed words. */
export function keptNotFoodRow(needsInput: NeedsInput | null, typed: string | null | undefined, existingRows: number, typedEntry = false) {
  if (!typedEntry) return null;
  if (existingRows > 0) return null;
  const repeated = needsInput?.short === 'No food found';
  const emptyAnswer = needsInput === null;
  if (!repeated && !emptyAnswer) return null;
  const words = (typed ?? '').trim();
  if (!words) return null;
  const name = [...words].slice(0, 160).join('');
  return {
    name, portion_text: null, portion_grams: null, box: null, mask_path: null, supersedes: null,
    nutrition: {
      calories: null, protein_g: null, carbs_g: null, fat_g: null, fibre_g: null, sugar_g: null, sodium_mg: null,
      resolution: null, micronutrients: [], source_ref: unavailableRef({code: 'not_food', detail: NOT_FOOD_DETAIL}),
    },
  };
}
