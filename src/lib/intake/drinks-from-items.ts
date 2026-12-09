import {sharedPotMarker} from '../nutrition/hot-pot';
import {ALCOHOLIC_NAME,alcoholGrams,itemCaffeineUnknown,isAlcoholic,itemAlcoholUnknown,keepsCaffeine} from './alcohol';
import type { SupabaseClient } from '@supabase/supabase-js';
import { getCurrentItems, toNumber, type Numeric, type StoredNutrient } from '@/lib/nutrition/totals';
import { ioError } from '@/lib/worker/errors';

// WWEIA names: https://www.ars.usda.gov/ARSUserFiles/80400530/pdf/2123/Food_Category_List_2021-2023.pdf
const BEVERAGE_CATEGORIES = new Set(['beverages', 'water', 'soft drinks', 'coffee', 'tea', 'milk', 'milk substitutes', 'fruit juice', 'vegetable juice', 'alcoholic beverages', 'sports and energy drinks', 'nutritional beverages',
  'tap water', 'bottled water', 'flavored or carbonated water', 'enhanced water', 'enhanced or fortified water',
  'diet soft drinks', 'diet sport and energy drinks', 'other diet drinks', 'fruit drinks', 'sport and energy drinks', 'smoothies and grain drinks',
  'citrus juice', 'apple juice', 'other fruit juice', 'beer', 'wine', 'liquor and cocktails',
  'milk, whole', 'milk, reduced fat', 'milk, lowfat', 'milk, nonfat', 'flavored milk, whole', 'flavored milk, reduced fat', 'flavored milk, lowfat', 'flavored milk, nonfat',
  'milk shakes and other dairy drinks', 'plant-based milk', 'soy milk', 'baby juice', 'baby water']);
const PLAIN_DRINKS = new Set(['water', 'sparkling water', 'coffee', 'black coffee', 'espresso', 'americano', 'tea', 'green tea', 'black tea', 'cola', 'coca-cola', 'coca cola', 'cocacola', 'coke', 'pepsi', 'diet cola', 'diet coke', 'coke zero', 'coca-cola zero', 'diet pepsi', 'pepsi max', 'pepsi zero', 'evian bottled water']);
export type DrinkItem = { id: string; name: string; portion_text?: string | null; portion_grams: Numeric; food_category?: string | null; source_ref?:string|null; micronutrients?: StoredNutrient[] };
export type ItemDrink = { post_item_id: string; kind: 'water' | 'caffeine' | 'alcohol'; amount: number|null; ml: number; label: string; caffeineMg: number; caffeineUnknown?:true; alcoholG: number|null };
// SR Legacy puts liquid milk and solid cheese in the same category. This
// owner-approved fallback is limited to that proven ambiguous category and
// complete beverage nouns. It never treats "milk chocolate" as "chocolate milk",
// and reference-style comma qualifiers cannot admit dry/condensed products.
const DAIRY_DRINK_PREFIX = '(?:plain|whole|skim|skimmed|nonfat|fat[- ]free|low[- ]fat|reduced[- ]fat|[0-4](?:\\.\\d+)?%|chocolate|vanilla|strawberry|banana)';
const PLAIN_DAIRY_DRINK = new RegExp(`^(?:${DAIRY_DRINK_PREFIX}\\s+){0,2}(?:milk|buttermilk|eggnog|milkshake|milk shake)(?:\\s+\\(?(?:whole|skim|skimmed|nonfat|fat[- ]free|low[- ]fat|reduced[- ]fat|[0-4](?:\\.\\d+)?%(?: fat)?)\\)?)?$`);
const DAIRY_QUALIFIERS = new Set(['whole', 'fluid', 'chocolate', 'commercial', 'nonfat', 'lowfat', 'low fat', 'reduced fat', 'fat free', 'cultured', 'plain', 'sweetened', 'unsweetened', 'skim', 'vanilla', 'strawberry', 'buttermilk']);
function ambiguousDairyDrink(name: string): boolean {
  const normalized = name.trim().toLowerCase().replace(/\s+/g, ' ');
  if (PLAIN_DAIRY_DRINK.test(normalized)) return true;
  const parts = normalized.split(',').map(part => part.trim());
  return parts.length > 1 && ['milk', 'buttermilk', 'eggnog', 'milkshake', 'milk shake'].includes(parts[0])
    && parts.slice(1).every(part => DAIRY_QUALIFIERS.has(part) || /^[0-4](?:\.\d+)?% milkfat$/.test(part)
      || /^(?:with|without) added vitamin (?:a|d|a and vitamin d)$/.test(part));
}
// #988: with no category, the name decides, by one rule over the two existing lists. The drink is the
// part before "with", "in", "on", a comma or a bracket, and that part must be or end with a plain drink
// ("iced black coffee", "a can of Coca-Cola") or an alcoholic drink name ("rum cocktail"). A food that
// only mentions a drink ("coffee cake", "tea-smoked duck", "chicken braised in cola") stays a food.
const ALCOHOLIC_DRINK_ENDING = new RegExp(`(?:${ALCOHOLIC_NAME.source})$`, 'i');
function plainDrinkName(name: string): boolean {
  const words = name.trim().toLowerCase().replace(/\s+/g, ' ').split(/[,(]| (?:with|in|on) /)[0].trim().split(' ');
  return ALCOHOLIC_DRINK_ENDING.test(words.join(' ')) || words.some((_, start) => PLAIN_DRINKS.has(words.slice(start).join(' ')));
}
export function isDrinkItem(item: Pick<DrinkItem, 'name' | 'food_category' | 'source_ref'>): boolean {
  if(sharedPotMarker(item.source_ref))return false;
  const category = item.food_category?.trim().toLowerCase();
  return category ? (category === 'dairy and egg products' && ambiguousDairyDrink(item.name)) || BEVERAGE_CATEGORIES.has(category) || /\b(?:beverage|beverages|drink|drinks|juice|soda|coffee|tea|water)\b/.test(category)
    : plainDrinkName(item.name);
}
/** A volume alone never makes food a beverage. Nutrients are already scaled to
 * the consumed portion. A drink with no caffeine figure has no assumed one. */
export function drinksFromItems(items: readonly DrinkItem[]): ItemDrink[] {
  return items.flatMap<ItemDrink>(item => {
    if (!isDrinkItem(item)) return [];
    const volume=item.portion_text?.match(/(?:^|[\s(])(\d+(?:\.\d+)?)\s*ml\b/i);
    const ml=volume?Math.min(5000,Math.round(Number(volume[1]))):null;
    // A fully uneaten drink contributes no intake, rather than one phantom ml.
    if (ml===null||!Number.isFinite(ml)||ml<1) return [];
    const measured = item.micronutrients?.find(n => n.nutrientId === 1057 && n.basis === 'portion');
    const nutrient = keepsCaffeine(item) ? measured : undefined;
    const caffeineMg = Math.min(1000, Math.max(0, Math.round(nutrient ? toNumber(nutrient.value) : 0)));
    // #987: a coffee, tea or cola with no caffeine figure is not logged as water: its caffeine is unknown, not zero.
    if (itemCaffeineUnknown(item)) return [{post_item_id:item.id,kind:'caffeine' as const,amount:null,ml,label:item.name.trim().slice(0,40)||'Drink',caffeineMg:0,caffeineUnknown:true as const,alcoholG:0}];
    // 0097 keeps unknown item alcohol explicit without losing its known caffeine.
    if(itemAlcoholUnknown(item))return [{post_item_id:item.id,kind:'alcohol' as const,amount:null,ml,label:item.name.trim().slice(0,40)||'Drink',caffeineMg,alcoholG:null}];
    if(isAlcoholic(item)&&alcoholGrams(item.micronutrients)===0)return [{post_item_id:item.id,kind:'water' as const,amount:ml,ml,label:item.name.trim().slice(0,40)||'Drink',caffeineMg,alcoholG:0}];
    if(isAlcoholic(item))return [{post_item_id:item.id,kind:'alcohol' as const,amount:Math.min(500,Math.max(1,Math.round(alcoholGrams(item.micronutrients)))),ml,label:item.name.trim().slice(0,40)||'Drink',caffeineMg,alcoholG:alcoholGrams(item.micronutrients)}];
    return [{ post_item_id: item.id, kind: caffeineMg >= 1 ? 'caffeine' as const : 'water' as const,
      amount: caffeineMg >= 1 ? caffeineMg : ml, ml, label: item.name.trim().slice(0, 40) || 'Drink', caffeineMg, alcoholG:0 }];
  });
}
export async function syncItemDrinks(db: SupabaseClient, postId: string): Promise<void> {
  const items = await getCurrentItems(db, postId, { requireNutrition: true });
  const projected:typeof items=[];
  for(const item of items){
    // Existing copies/retained rows also keep their fluid at regeneration. Read
    // their exact selected record; a missing pair never becomes a1:1 fallback.
    if(isDrinkItem(item)&&!/(?:^|[\s(])\d+(?:\.\d+)?\s*ml\b/i.test(item.portion_text??'')
      &&toNumber(item.portion_grams)>0&&/^[1-9]\d*$/.test(item.source_ref??'')){
      const {getFoodById}=await import('@/lib/fdc/client');
      const {resolveMatchedDrinkNutrition}=await import('@/lib/fdc/drink-volume-nutrition');
      const food=await getFoodById(db,Number(item.source_ref),undefined,{requireDeclaredPortions:true});
      const resolved=await resolveMatchedDrinkNutrition(db,food,item.name,item.portion_text,toNumber(item.portion_grams));
      if(resolved){projected.push({...item,portion_text:resolved.portionText});continue;}
    }
    projected.push(item);
  }
  const { error, status } = await db.rpc('sync_item_drinks', { p_post_id: postId, p_rows: drinksFromItems(projected).map(row => ({ post_item_id: row.post_item_id, kind: row.kind, amount: row.amount, ml: row.ml, label: row.label })) });
  if (error) throw ioError('Drink records could not be saved.', error, status);
}
