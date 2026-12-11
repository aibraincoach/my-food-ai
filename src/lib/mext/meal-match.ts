import {nutritionSourceRef} from '@/lib/fdc/nutrients';
import {createMealFoodMatcher} from '@/lib/fdc/meal-match';
import {resolveFoodMatchDetailed,traceNutritionReuse} from '@/lib/fdc/match';
import {MetaApiError} from '@/lib/meta/client';
import {resolveFoodReference} from '@/lib/mext/resolve';
import {mextSourceRef} from '@/lib/mext/record';
import type {NutritionReference,SourceContext} from './match';
type Options=NonNullable<Parameters<typeof resolveFoodMatchDetailed>[4]>;
type Match=Awaited<ReturnType<typeof resolveFoodMatchDetailed>>&{reference?:NutritionReference|null};
/** Preserve the USDA path, including its cache and trace projection, exactly. */
export function createMealReferenceMatcher(admin:Parameters<typeof resolveFoodMatchDetailed>[0]){
 const usda=createMealFoodMatcher(admin,resolveFoodMatchDetailed,traceNutritionReuse);
 const localized=new Map<string,Promise<Match>>();
 return async(name:string,caption:string,signal:AbortSignal,options:Options={},context:SourceContext={kind:'usda-only'}):Promise<Match>=>{
  if(context.kind==='usda-only')return usda(name,caption,signal,options);
  if(signal.aborted)throw new MetaApiError(503,'Food resolution budget was exhausted.');
  const key=JSON.stringify([name.trim(),caption,options,context]);
  const prior=localized.get(key);
  if(prior){const match=await prior;if(signal.aborted)throw new MetaApiError(503,'Food resolution budget was exhausted.');
   await traceNutritionReuse(name,{source_ref:match.reference?.source==='mext'?mextSourceRef(match.reference.food.foodNumber):nutritionSourceRef(match.food,match.unavailable),resolution:match.resolution??null},'shared');return match;}
  const pending=resolveFoodReference(admin,name,context,caption,signal,options).then(result=>({...result,food:result.reference?.source==='usda'?result.reference.food:null}));
  localized.set(key,pending);return pending;
 };
}
