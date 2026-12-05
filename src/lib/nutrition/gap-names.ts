import {itemAppName,displayAppName,type AppName,type ItemNameSource} from './app-name';
import {NUTRIENT_KEYS,nutritionNumber,type NutritionGap,type NutritionLike,type MissingNutrition} from './totals';
import type {NutritionTranslator} from '@/i18n/nutrition';
export type AppNamedGap=NutritionGap&{appName?:AppName};
type GapItem=ItemNameSource&NutritionLike&{missing?:MissingNutrition};
// Totals keep their stored-name keys. Attribute only an item's own missing
// nutrients before grouping its display identity; a measured namesake has no gap.
export function appNamedGaps(gaps:NutritionGap[],items:GapItem[]):AppNamedGap[]{
 return gaps.flatMap(gap=>{
  const matching=items.filter(item=>item.name===gap.name);
  if(!matching.length)return[gap];
  const identities=new Map<string,AppNamedGap>();
  for(const item of matching){
   const nutrients=gap.nutrients.filter(key=>{const explicit=item.missing?.[key];return explicit?.length?explicit.includes(gap.name):nutritionNumber(item[key])===null;});
   if(!nutrients.length)continue;
   const app=itemAppName(item),key=JSON.stringify(app),prior=identities.get(key);
   if(prior)prior.nutrients=NUTRIENT_KEYS.filter(key=>prior.nutrients.includes(key)||nutrients.includes(key));
   else identities.set(key,{name:gap.name,nutrients,...(app?{appName:app}:{})});
  }
  const attributed=[...identities.values()];
  const leftover=gap.nutrients.filter(key=>!attributed.some(row=>row.nutrients.includes(key)));
  return [...attributed,...(leftover.length?[{name:gap.name,nutrients:leftover}]:[])];
 });
}
// Merge equivalent display names only after localization, preserving the old
// single English sentence while Japanese app names and typed literals separate.
export function displayNamedGaps(gaps:AppNamedGap[],t:NutritionTranslator):NutritionGap[]{
 const byName=new Map<string,NutritionGap>();
 for(const gap of gaps){
  const name=displayAppName(gap.appName,gap.name,t),prior=byName.get(name);
  if(prior)prior.nutrients=NUTRIENT_KEYS.filter(key=>prior.nutrients.includes(key)||gap.nutrients.includes(key));
  else byName.set(name,{name,nutrients:[...gap.nutrients]});
 }
 return [...byName.values()];
}
