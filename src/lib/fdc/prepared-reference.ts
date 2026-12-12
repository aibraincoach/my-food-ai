import type{FdcFood}from'./client';
import{kcalPer100g,nutritionBasis}from'./nutrients';
import{isDrinkItem}from'../intake/drinks-from-items';
import{nameKinds}from'./record-kind';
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
const DRY_TARGET=/\b(raw|uncooked|dry|dried|powder(?:ed)?|concentrate|cake mix|batter mix|soup mix)\b/i;
const dryTarget=(name:string)=>{const head=name.split(/\bwith\b/i)[0];return DRY_TARGET.test(head)&&!COOKED.test(head);};
const COOKED=/\b(cooked|prepared|served|grilled|roast(?:ed)?|baked|fried|braised|steamed|boiled|stewed|barbecued?|bbq|sauteed|seared|poached|stir[- ]?fried|reconstituted|rehydrated)\b/i;
export function preparedKind(name:string):PreparedKind|null{
 if(dryTarget(name))return null;
 if(/\b(soup|laksa|ramen|pho|soto|broth|chowder)\b/i.test(name))return'soup';
 if(/\b(rice|nasi|noodles?|mie|pasta|spaghetti|macaroni|vermicelli|bihun|congee|porridge)\b/i.test(name))return'cookedGrain';
 if(/\b(curry|kari|stew|casserole|rendang|mixed dish)\b/i.test(name))return'mixedDish';
 // A bowl/plate is preparation evidence, not permission to guess a food kind.
 return null;
}
export function asEatenTarget(name:string,portionText?:string|null):boolean{
 return !dryTarget(name)&&(preparedKind(name)!==null||COOKED.test(name)||/\b(cakes?|pancakes?|waffles?|coffee|tea|drinks?|smoothies?|milkshakes?|juice|cocoa|lemonade)\b/i.test(name)||(nameKinds(name).size>0&&/\b(bowl|plate)\b/i.test(portionText??'')));
}
/** Raw can be the as-eaten state of fruit/salad. It conflicts with a COOKED
 * target; dry/as-packaged bases conflict with served/prepared targets. */
export function referenceStateRefusal(name:string,state:string):boolean {
 // USDA's cooking method dry heat is not dry/as-packaged material. Remove
 // only that complete phrase; a separate dry/powder/concentrate still refuses.
 const materialState=state.replace(/\bdry[ -]+heat\b/gi,' ');
 const cooked=!dryTarget(name)&&(COOKED.test(name)||preparedKind(name)!==null);
 return /\b(dry|dried|powder(?:ed)?|concentrat(?:e|ed)|dehydrated|after (?:preparation|cooking)|add(?:ing)? water|requires? (?:preparation|cooking))\b/i.test(materialState)||(cooked&&/\b(raw|uncooked)\b/i.test(materialState));
}
export function preparedReferenceRefusal(name:string,food:FdcFood,portionText?:string|null):'as_packaged'|'as_eaten_unproved'|'density'|'whole_dish'|'unsupported_type'|'preparation'|null{
 // Planner07:30 universal APP fence. FAO general Atwater factor9kcal/g fat,
 // https://www.fao.org/4/y5022e/y5022e04.htm ; specific factors can vary.
 // This900kcal/100g policy is not a published universal physical theorem.
 const energy=kcalPer100g(food);if(energy!==null&&energy>900)return'density';
 if(!asEatenTarget(name,portionText))return null;
 const state=[food.description,food.householdServingFullText,food.foodCategory].filter(Boolean).join(' ');
 if(!['Foundation','SR Legacy','Survey (FNDDS)','Branded'].includes(food.dataType))return'unsupported_type';
 // An ordinary classification does not certify preparation. Explicit raw/dry
 // records cannot price a cooked target, including seared/poached/rehydrated.
 if(referenceStateRefusal(name,state))return food.dataType==='Branded'?'as_packaged':'preparation';
 if(food.dataType==='Branded'){
  // Serving grams alone never prove preparation: the real60g bowl is a dry pack.
  const nativeDrink=nutritionBasis(food)==='ml'&&isDrinkItem({name:food.description,food_category:food.foodCategory});
  if(!nativeDrink&&!/\b(prepared|ready[ -]to[ -](?:eat|serve|drink)|fully cooked|cooked|heat[ -]and[ -]serve)\b/i.test(state))return'as_eaten_unproved';
 }
 const kind=preparedKind(name);if(kind){
  const energy=kcalPer100g(food);if(energy===null||energy>PREPARED_DENSITY[kind].ceiling)return'density';
  const description=food.description+' '+(food.foodCategory??'');
  const whole=kind==='soup'?/\b(soups?|broth|ramen|pho|laksa|chowder)\b/i:kind==='cookedGrain'?/\b(rice|pasta|noodles?|grains?|spaghetti|macaroni|porridge|congee|vermicelli)\b/i:/\b(curry|stew|casserole|mixed dish(?:es)?|mixtures?)\b/i;
  if(!whole.test(description))return'whole_dish';
 }
 return null;
}

/** Explicit target states must remain explicit; cooked targets cannot use an
 * ordinary record whose as-eaten state is unproved. Dry heat is a method. */
export function sameReferenceState(name:string,state:string,portionText?:string|null):boolean{
 const material=state.replace(/\bdry[ -]+heat\b/gi,' ');
 if(asEatenTarget(name,portionText))return !referenceStateRefusal(name,state)&&asEatenTarget(state);
 if(/\b(raw|uncooked)\b/i.test(name))return /\b(raw|uncooked)\b/i.test(material)&&!COOKED.test(material);
 if(dryTarget(name))return /\b(dry|dried|powder(?:ed)?|concentrate|cake mix|batter mix|soup mix)\b/i.test(material)&&!COOKED.test(material);
 return true;
}
