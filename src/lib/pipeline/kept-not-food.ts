import {unavailableRef} from '@/lib/fdc/unavailable';
import type {NeedsInput} from './needs-input';

// #1827: the sentence the meal page shows for this item comes from source_ref
// code 'not_food' (messages modelNotFood); the detail is stored model data.
export const NOT_FOOD_DETAIL = 'The model did not treat this as a food.';
// The two built-in actions on a "No food found" question keep their own paths.
const DISCARD_ANSWERS = new Set(['Nothing to log', 'Just water']);

/** After the person answers a "No food found" question on a typed entry and the
 * model still finds no food, the typed words are saved as one item with no
 * nutrition (the existing model-not-food line) instead of holding the meal on a
 * second question. Returns null when the existing behaviour must run: not a
 * no-food answer, the meal already has items, no typed words, or a built-in
 * action answer ('Nothing to log', 'Just water'). */
export function keptNotFoodRow(needsInput: NeedsInput | null, typed: string | null | undefined, existingRows: number) {
  if (!needsInput || needsInput.short !== 'No food found' || existingRows > 0) return null;
  const words = (typed ?? '').trim();
  if (!words || DISCARD_ANSWERS.has(words)) return null;
  const name = [...words].slice(0, 160).join('');
  return {
    name, portion_text: null, portion_grams: null, box: null, mask_path: null, supersedes: null,
    nutrition: {
      calories: null, protein_g: null, carbs_g: null, fat_g: null, fibre_g: null, sugar_g: null, sodium_mg: null,
      resolution: null, micronutrients: [], source_ref: unavailableRef({code: 'not_food', detail: NOT_FOOD_DETAIL}),
    },
  };
}
