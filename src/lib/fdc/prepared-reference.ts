import type{FdcFood}from'./client';
import{kcalPer100g,nutritionBasis}from'./nutrients';
import{isDrinkItem}from'../intake/drinks-from-items';
import{nameKinds}from'./record-kind';
import{MAX_KCAL_PER_100G}from'../nutrition/limits';
// USDA FNDDS2021–23, Nutrient Values.xlsx SHA256518ea282df6e9dc949cbcfff0e95d458ae479ce7b19244fd36e66457939ea77a.
// Per100g edible portion, official source:
// https://www.ars.usda.gov/ARSUserFiles/80400530/apps/2021-2023%20FNDDS%20At%20A%20Glance%20-%20FNDDS%20Nutrient%20Values.xlsx
// These are APP rejection fences, not USDA-published upper limits: round UP to
//50kcal(median+6*MAD), retaining broad recipe variation. Every member/code and
// derivation is recorded in docs/fdc-prepared-reference.md. Unknown stays unknown.
export const PREPARED_DENSITY={
 soup:{ceiling:200,median:55,mad:21,count:75,categories:['3804','3806','3808']},
 cookedGrain:{ceiling:300,median:131,mad:22,count:398,categories:['3202','3204','3402','4002','4004']},
 mixedDish:{ceiling:300,median:139,mad:21,count:514,categories:['3002','3004','3006','3506']},
}as const;
export type PreparedKind=keyof typeof PREPARED_DENSITY;
const DRY_TARGET=/\b(raw|uncooked|dry|dried|dehydrated|powder(?:ed)?|concentrat(?:e|ed)|condensed|cake mix|batter mix|soup mix)\b/i;
const stripDryMethods=(text:string)=>text.replace(/\bdry[ -]+(?:heat|roast(?:ed)?|aged?)\b/gi,' ');
const dryDishStyle=(text:string)=>{
 const primary=text.split(/\bwith\b/i)[0],head=primary.split(',')[0].trim();
 return /\bdry\b/i.test(primary)&&/\b(curry|kari|w[ao]nt[ao]n\s+mee)\s*(?:\(\s*dry\s*\))?$/i.test(head)
  &&! /\b(raw|uncooked|dried|dehydrated|powder(?:ed)?|concentrat(?:e|ed)|condensed|instant|mix|packaged)\b/i.test(primary);
};
const dryTarget=(name:string)=>{const head=name.split(/\bwith\b/i)[0];return !dryDishStyle(head)&&DRY_TARGET.test(stripDryMethods(head))&&!COOKED.test(head);};
export const COOKED=/\b(cooked|prepared|served|brewed|grilled|broiled|pan[- ]browned|simmered|smoked|toasted|microwaved|roast(?:ed)?|baked|fried|braised|steamed|boiled|stewed|barbecued?|bbq|sauteed|seared|poached|stir[- ]?fried|reconstituted|rehydrated)\b/i;
const SNACK_FORM=/\b(crackers?|chips?|crisps?|puffs?|cereal bars?|(?:krispies|crispy|cereal) treats?|snacks?)\b/i;
const primaryName=(name:string)=>{
 const head=name.split(/\bwith\b/i)[0],parts=head.split(/\b(and|plus)\b|[,&;+]/i).filter(part=>part&&!/^(and|plus)$/i.test(part.trim()));
 const side=parts.findIndex((part,index)=>index>0&&SNACK_FORM.test(part));
 return side>0?parts.slice(0,side).join(' '):head;
};
export function preparedKind(name:string):PreparedKind|null{
 if(dryTarget(name))return null;
 const primary=primaryName(name);
 // Product nouns describe ingredients/condiments rather than cooked grain dishes.
 const productHead=primary.split(/\b(?:in|with)\b|,/i)[0].trim();
 if(/\bsoup[ -]+(?:dumplings?|buns?)\b/i.test(productHead))return null;
 if(/\b(flours?|bran(?: oil)?|oils?|sauces?|stew meat)\s*$/i.test(productHead)||(/\bcereals?\s*$/i.test(productHead)&&!COOKED.test(primary)))return null;
 // Snack forms do not inherit the cooked-grain fence from an ingredient word.
 if(SNACK_FORM.test(primary))return null;
 if(/\b(soup|laksa|ramen|pho|soto|broth|chowder)\b/i.test(primary))return'soup';
 if(/\b(rice|nasi|noodles?|mie|mee|pasta|spaghetti|macaroni|vermicelli|bihun|congee|porridge)\b/i.test(primary)&&! /\b(cakes?|flakes?|bars?)\b/i.test(primary))return'cookedGrain';
 if(/\b(curry|kari|stew|casserole|rendang|mixed dish)\b/i.test(primary))return'mixedDish';
 // A bowl/plate is preparation evidence, not permission to guess a food kind.
 return null;
}
export function asEatenTarget(name:string,portionText?:string|null):boolean{
 if(SNACK_FORM.test(primaryName(name))&&!COOKED.test(primaryName(name)))return false;
 return !dryTarget(name)&&(preparedKind(name)!==null||COOKED.test(name)||/\b(cakes?|pancakes?|waffles?|dumplings?|buns?|coffee|tea|drinks?|smoothies?|milkshakes?|juice|cocoa|lemonade)\b/i.test(name)||(nameKinds(name).size>0&&/\b(bowl|plate)\b/i.test(portionText??'')));
}
/** Raw can be the as-eaten state of fruit/salad. It conflicts with a COOKED
 * target; dry/as-packaged bases conflict with served/prepared targets. */
export function referenceStateRefusal(name:string,state:string):boolean {
 // USDA's cooking method dry heat is not dry/as-packaged material. Remove
 // only that complete phrase; a separate dry/powder/concentrate still refuses.
 const methodState=stripDryMethods(state),materialState=dryDishStyle(methodState)?methodState.replace(/\bdry\b/gi,' '):methodState;
 const cooked=!dryTarget(name)&&(COOKED.test(name)||preparedKind(name)!==null||/\bsoup[ -]+(?:dumplings?|buns?)\b/i.test(name));
 // These describe the consumed record, unlike instructions to add water later.
 const prepared=/\b(prepared with water|reconstituted|rehydrated)\b/i.test(materialState);
 return (!prepared&&/\b(dry|dried|powder(?:ed)?|concentrat(?:e|ed)|dehydrated|condensed)\b/i.test(materialState))||/\b(after (?:preparation|cooking)|add(?:ing)? water|requires? (?:preparation|cooking)|not (?:prepared|cooked)|unprepared)\b/i.test(materialState)||(cooked&&/\b(raw|uncooked)\b/i.test(materialState));
}
// USDA SR28 NDB04001 beef tallow is902kcal/100g. Planner14:22 sets910
// above real pure-fat records; general Atwater9 is not an exact upper bound.
// https://www.ars.usda.gov/ARSUserFiles/80400525/Data/SR/SR28/reports/sr28fg04.pdf#page=17
export const UNIVERSAL_DENSITY_CEILING=MAX_KCAL_PER_100G;
type PreparedRefusal='as_packaged'|'as_eaten_unproved'|'density'|'whole_dish'|'unsupported_type'|'preparation'|null;
export function preparedReferenceRefusal(name:string,food:FdcFood,portionText?:string|null):PreparedRefusal{
 return preparedFoodRefusal(name,food,portionText,false);
}
export function preparedEstimateRefusal(name:string,food:FdcFood,_portionText?:string|null):PreparedRefusal{
 if(food.dataType!=='Estimate')return'unsupported_type';
 // The estimate prompt defines as-eaten state; basis is disclosure, not a record.
 const energy=kcalPer100g(food),kind=preparedKind(name);
 return energy===null||energy>(kind?PREPARED_DENSITY[kind].ceiling:UNIVERSAL_DENSITY_CEILING)?'density':null;
}
function preparedFoodRefusal(name:string,food:FdcFood,portionText:string|null|undefined,allowEstimate:boolean):PreparedRefusal{
 const energy=kcalPer100g(food);if(energy===null||energy>UNIVERSAL_DENSITY_CEILING)return'density';
 const state=[food.description,food.householdServingFullText,food.foodCategory].filter(Boolean).join(' ');
 // A concentrate target cannot use diluted soup, including in the exact chooser.
 // Keep the existing dry-packet contract for targets without this explicit form.
 if(dryTarget(name)&&/\b(concentrat(?:e|ed)|condensed)\b/i.test(name)&&!sameReferenceState(name,state,portionText))return'preparation';
 if(!asEatenTarget(name,portionText))return null;
 if(!['Foundation','SR Legacy','Survey (FNDDS)','Branded'].includes(food.dataType)&&!(allowEstimate&&food.dataType==='Estimate'))return'unsupported_type';
 // An ordinary classification does not certify preparation. Explicit raw/dry
 // records cannot price a cooked target, including seared/poached/rehydrated.
 if(referenceStateRefusal(name,state))return food.dataType==='Branded'?'as_packaged':'preparation';
 if(food.dataType==='Branded'){
  // Serving grams alone never prove preparation: the real60g bowl is a dry pack.
  const nativeDrink=nutritionBasis(food)==='ml'&&isDrinkItem({name:food.description,food_category:food.foodCategory});
  const preparationProof=state.replace(/\bserved\b/gi,' ');
  if(!nativeDrink&&!COOKED.test(preparationProof)&&!/\b(ready[ -]to[ -](?:eat|serve|drink)|heat[ -]and[ -]serve)\b/i.test(state))return'as_eaten_unproved';
 }
 // No density cohort does not waive identity: a fried pasta snack is still
 // grain food, so a soup/meat-only record cannot enter its exact chooser.
 if(preparedKind(name)===null&&nameKinds(name).has('grain')&&!nameKinds(food.description+' '+(food.foodCategory??'')).has('grain'))return'whole_dish';
 const kind=preparedKind(name);if(kind){
  const energy=kcalPer100g(food);if(energy===null||energy>PREPARED_DENSITY[kind].ceiling)return'density';
  const description=food.description+' '+(food.foodCategory??'');
  const whole=kind==='soup'?/\b(soups?|broth|ramen|pho|laksa|chowder)\b/i:kind==='cookedGrain'?/\b(rice|pasta|noodles?|mie|mee|grains?|spaghetti|macaroni|porridge|congee|vermicelli)\b/i:/\b(curry|stew|casserole|mixed dish(?:es)?|mixtures?)\b/i;
  if(!whole.test(description))return'whole_dish';
  // A broth base cannot price a noodle-soup meal; explicit broth targets remain broth.
  if(kind==='soup'&&/\b(laksa|ramen|pho|soto)\b/i.test(name)&&!/\b(broth|stock|bouillon)\b/i.test(name)
    &&/\b(broth|stock|bouillon)\b/i.test(description)&&!/\b(noodles?|rice|pasta|coconut|curry|laksa|ramen|pho|soto)\b/i.test(description))return'whole_dish';
 }
 return null;
}

/** Explicit target states must remain explicit; cooked targets cannot use an
 * ordinary record whose as-eaten state is unproved. Dry heat is a method. */
export function sameReferenceState(name:string,state:string,portionText?:string|null):boolean{
 const material=stripDryMethods(state);
 if(asEatenTarget(name,portionText)){
  // An explicitly absent dressing does not turn a produce salad into a condiment.
  const kinds=nameKinds(name.split(/\bwithout\b/i)[0]),rawProduce=!COOKED.test(name)&&preparedKind(name)===null&&kinds.size>0&&[...kinds].every(kind=>kind==='fruit'||kind==='vegetable');
  // The target portion is not evidence about the reference preparation state.
  return !referenceStateRefusal(name,state)&&(rawProduce||asEatenTarget(state));
 }
 if(/\b(raw|uncooked)\b/i.test(name))return /\b(raw|uncooked)\b/i.test(material)&&!COOKED.test(material);
 if(dryTarget(name))return /\b(dry|dried|dehydrated|powder(?:ed)?|concentrat(?:e|ed)|condensed|cake mix|batter mix|soup mix)\b/i.test(material)&&!COOKED.test(material);
 return true;
}
