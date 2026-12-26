// #1822: numbers that can't be right. A food record or estimate that breaks a rule is never chosen, so the search goes on
// to the next one; when none is left the food has no number. Nothing is cut down to a limit.
// The rules are checked against every USDA Foundation, SR Legacy and FNDDS record: docs/accuracy.md.
import {ALCOHOL_CATEGORIES,ALCOHOLIC_NAME} from '../intake/alcohol';
type Nutrient={nutrientId:number;value:number;unitName?:string};
export type LimitRule='energy-density'|'macros-over-weight'|'energy-over-macros'|'sodium'|'sugar-over-carbs'|'fibre-over-carbs'|'caffeine';
/** kcal per 100 g: pure fat is 902 in USDA's tables. */
export const MAX_KCAL_PER_100G=910;
/** mg per 100 g: table salt, USDA 173468, is 38,758. */
export const MAX_SODIUM_PER_100G=40_000;
/** mg for one drink: over 10 double espressos, or a spoon of pure caffeine. */
export const MAX_DRINK_CAFFEINE_MG=1000;
/** mg per 100 g for any coffee or tea as drunk; USDA's espresso, 171891, is 212. */
export const MAX_BREWED_CAFFEINE_PER_100G=400;
// mg per 100 g as drunk, with room above the strongest ordinary record: brewed coffee 40, tea 20, cola 10, energy drink 32.
const CAFFEINE_PER_100G:readonly [RegExp,number][]=[
 [/\b(?:espresso|ristretto|macchiato|cortado|doppio|(?:cuban|turkish|greek) coffee|coffee, (?:cuban|turkish))\b/i,MAX_BREWED_CAFFEINE_PER_100G],
 [/\b(?:cola|coke|pepsi)\b/i,40],
 [/\benergy drink\b/i,80],
 [/\bmatcha\b/i,150],
 [/\btea\b/i,120],
 [/\b(?:coffee|latte|cappuccino|americano|flat white|mocha|cold brew)\b/i,150],
];
// Dry, concentrated or solid: the ceilings above are for a drink.
const NOT_THE_DRINK=/\b(?:powder(?:ed)?|instant|dry|dried|grounds?|beans?|leaves|concentrate|shots?|cake|cookies?|biscuits?|ice cream|chocolate|candy|extract|supplement|yogh?urt|pudding|mousse|granola|bar|chicken|duck|eggs?|pork|beef|ribs)\b/i;
// Milk or water on a few shots: four shots of the strongest are under 320 mg, whatever the size of the cup.
const ON_SHOTS=/\b(?:macchiato|latte|cappuccino|cortado|flat white|mocha|americano)\b/i,MAX_ON_SHOTS_MG=320;
// Any word that can mean a drink with alcohol. A word too many only leaves one rule out; a word too few refuses a right record.
const ALCOHOL=/\b(?:alcohol(?:ic)?|beers?|ales?|ipa|lagers?|pilsn?ers?|stouts?|porter|wines?|champagne|prosecco|cava|sherry|port|vermouth|marsala|mead|sake|soju|shochu|umeshu|makgeolli|baijiu|liqueurs?|liquors?|spirits?|whisk(?:e)?y|bourbon|scotch|vodka|rum|gin|tequila|mezcal|cacha[cç]a|pisco|brandy|cognac|armagnac|grappa|schnapps|absinthe|amaretto|limoncello|aperol|campari|bitters|cocktails?|(?:\w+)?tini|negroni|manhattan|cosmopolitan|bellini|mimosa|old[- ]fashioned|caipirinha|paloma|mai tai|pi[nñ]a colada|long island|spritz(?:er)?|highball|ch[uū]-?hai|hard (?:seltzer|lemonade|tea|kombucha)|ciders?|extract)\b|日本酒|焼酎|梅酒|ビール|ワイン|ウイスキー|ウォッカ|酎ハイ|チューハイ|ハイボール|サワー/i;
const mayHoldAlcohol=(name:string,food:{description?:string;foodCategory?:string|null})=>ALCOHOL_CATEGORIES.has((food.foodCategory??'').trim().toLowerCase())||[name,food.description??''].some(text=>ALCOHOL.test(text)||ALCOHOLIC_NAME.test(text));
const kcalOf=(n:Nutrient)=>/^kj$/i.test(n.unitName??'')?n.value*0.239006:n.value;
const drinkOnShots=(name:string)=>ON_SHOTS.test(name)&&!NOT_THE_DRINK.test(name);
/** The size a drink on shots is checked at, as an option for the matcher: its stated volume, or its weight. */
export function drinkSize(name:string,portionText:string|null|undefined,grams:number|null):{drinkMl?:number}{
 if(!drinkOnShots(name))return {};
 const stated=portionText?.match(/(\d+(?:\.\d+)?)\s*ml\b/i),ml=stated?Number(stated[1]):grams;
 return ml!==null&&ml>0?{drinkMl:ml}:{};
}
/** `per100` holds one food's nutrients per 100 g or 100 ml; `ml` is the size of the drink, when it is known. */
export function brokenLimits(name:string,food:{description?:string;foodCategory?:string|null;foodNutrients:readonly Nutrient[]},basis:'g'|'ml'='g',ml:number|null=null):LimitRule[]{
 const find=(...ids:number[])=>{for(const id of ids){const n=food.foodNutrients.find(row=>row.nutrientId===id);if(n&&Number.isFinite(n.value))return n;}return null;};
 const energy=find(1008,2047,2048),kcal=energy&&kcalOf(energy),protein=find(1003)?.value,fat=find(1004)?.value,carbs=find(1005)?.value,fibre=find(1079)?.value,sugar=find(2000,1063)?.value;
 const sodium=find(1093),caffeine=find(1057),alcohol=find(1018)?.value,broken:LimitRule[]=[];
 // 100 ml of a syrup weighs more than 100 g.
 const weight=basis==='ml'?1.5:1;
 if(kcal!=null&&kcal>MAX_KCAL_PER_100G*weight)broken.push('energy-density');
 if(protein!==undefined&&fat!==undefined&&carbs!==undefined){
  if(protein+fat+carbs>105*weight)broken.push('macros-over-weight');
  // Alcohol has calories of its own, and a label doesn't always state it.
  if(kcal!=null&&!(alcohol===undefined&&mayHoldAlcohol(name,food))&&kcal>1.25*(4*protein+4*carbs+9*fat+7*(alcohol??0))+20)broken.push('energy-over-macros');
 }
 if(sodium&&(/^g$/i.test(sodium.unitName??'')?sodium.value*1000:sodium.value)>MAX_SODIUM_PER_100G)broken.push('sodium');
 if(sugar!==undefined&&carbs!==undefined&&sugar>carbs*1.1+5)broken.push('sugar-over-carbs');
 if(fibre!==undefined&&carbs!==undefined&&fibre>carbs*1.1+2)broken.push('fibre-over-carbs');
 if(caffeine&&!NOT_THE_DRINK.test(name)){
  const ceiling=CAFFEINE_PER_100G.find(([drink])=>drink.test(name))?.[1];
  if(ceiling!==undefined&&caffeine.value>ceiling||ml!==null&&drinkOnShots(name)&&caffeine.value*ml/100>MAX_ON_SHOTS_MG)broken.push('caffeine');
 }
 return broken;
}
