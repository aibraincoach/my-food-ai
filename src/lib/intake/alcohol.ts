import type { StoredNutrient } from '@/lib/nutrition/totals';
export const ALCOHOL_CATEGORIES = new Set(['alcoholic beverages', 'beer', 'wine', 'liquor and cocktails']);
const CAFFEINE_SOURCE = /\b(coffee|espresso|tea|matcha|cola|coke|pepsi|coca[- ]?cola|energy|red bull|mate|guarana|kopi|teh|mocha|kahl[uú]a|chocolate|cocoa)\b/i;
const CAFFEINE_DRINK_CATEGORIES = new Set(['coffee', 'tea', 'soft drinks', 'carbonated soft drinks', 'energy drinks']);
const NO_CAFFEINE = /\b(herbal|rooibos|chamomile|camomile|peppermint|hibiscus|decaf(?:feinated)?|caffeine[- ]free)\b/i;
export const ALCOHOLIC_NAME = /\b(tiki|mojito|margarita|daiquiri|sangria|rum punch|alcoholic punch|spiked punch)\b|(?<!\b(?:fruit|shrimp|prawn|seafood|crab|lobster) )\bcocktail\b(?! sauce)/i;
const DRINK_NAME = /\b(beer|wine|juice|lemonade|soda|drink|cocktail|martini|cola|tea|coffee)\b/i;
export function alcoholGrams(micronutrients: readonly StoredNutrient[] | undefined): number {
  const n = micronutrients?.find(m => m.nutrientId === 1018 && m.basis === 'portion');
  return n ? Math.max(0, Number(n.value) || 0) : 0;
}
export function itemAlcoholUnknown(item:{name?:string;food_category?:string|null;micronutrients?:readonly StoredNutrient[]}):boolean{
 if(!isAlcoholic(item))return false;
 const n=item.micronutrients?.find(row=>row.nutrientId===1018&&row.basis==='portion');
 return !n||n.value===null||n.value===undefined||String(n.value).trim()===''||!Number.isFinite(Number(n.value))||Number(n.value)<0;
}
export function recordedAlcoholGrams(item:{name?:string;food_category?:string|null;micronutrients?:readonly StoredNutrient[]}):number|null{
 return itemAlcoholUnknown(item)?null:alcoholGrams(item.micronutrients);
}
export function sumRecordedAlcohol(values:readonly(number|null)[]):number|null{
 let total=0;for(const value of values){if(value===null)return null;total+=value;}return total;
}
export function isAlcoholic(item: { name?: string; food_category?: string | null; micronutrients?: readonly StoredNutrient[] }): boolean {
  const category = (item.food_category ?? '').trim().toLowerCase();
  return ALCOHOL_CATEGORIES.has(category) || alcoholGrams(item.micronutrients) >= 0.5 || ALCOHOLIC_NAME.test(item.name ?? '');
}
function isDrink(item: { name: string; food_category?: string | null; micronutrients?: readonly StoredNutrient[] }): boolean {
  const category = (item.food_category ?? '').trim().toLowerCase();
  return isAlcoholic(item) || CAFFEINE_DRINK_CATEGORIES.has(category) || ALCOHOL_CATEGORIES.has(category) || /\bbeverage/.test(category) || DRINK_NAME.test(item.name);
}
function namesCaffeineSource(item: { name: string; food_category?: string | null }): boolean {
  const category = (item.food_category ?? '').trim().toLowerCase();
  return (CAFFEINE_SOURCE.test(item.name) && !NO_CAFFEINE.test(item.name)) || CAFFEINE_DRINK_CATEGORIES.has(category);
}
// #987: a coffee or tea that should hold caffeine: its name names a caffeine source or its category is coffee or tea,
// and its name does not say it has none. With no caffeine figure its caffeine is unknown, never a known zero.
export function expectsCaffeine(item: { name: string; food_category?: string | null }): boolean {
  const category = (item.food_category ?? '').trim().toLowerCase();
  return (CAFFEINE_SOURCE.test(item.name) || category === 'coffee' || category === 'tea') && !NO_CAFFEINE.test(item.name);
}
// Drinks keep USDA caffeine only when the name or category names a caffeine source.
export function keepsCaffeine(item: { name: string; food_category?: string | null; micronutrients?: readonly StoredNutrient[] }): boolean {
  if (item.micronutrients?.some(n=>n.nutrientId===1057&&n.basis==='portion'&&n.userEntered===true)) return true;
  if (!isDrink(item)) return true;
  return namesCaffeineSource(item);
}

// A missing figure is different from a measured zero, including coffee/tea labels.
export function itemCaffeineUnknown(item: {name:string;food_category?:string|null;micronutrients?:readonly StoredNutrient[]}): boolean {
  const category=(item.food_category??'').trim().toLowerCase();
  return !isAlcoholic(item) && (category==='coffee'||category==='tea'||expectsCaffeine(item))
    && !item.micronutrients?.some(n=>n.nutrientId===1057&&n.basis==='portion'&&n.value!=null);
}
