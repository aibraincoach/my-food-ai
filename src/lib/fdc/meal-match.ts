import type {resolveFoodMatchDetailed,traceNutritionReuse} from './match';
type Resolver=typeof resolveFoodMatchDetailed;
type Match=Awaited<ReturnType<Resolver>>;
type Options=NonNullable<Parameters<Resolver>[4]>;

// One instance belongs to one meal operation. Cache only the match promise;
// callers retain each item's portion, geometry, pending kcal and persisted row.
export function createMealFoodMatcher(admin:Parameters<Resolver>[0],resolve:Resolver,reuse:typeof traceNutritionReuse){
 const matches=new Map<string,Promise<Match>>();
 return async(name:string,caption:string,signal:AbortSignal,options:Options={}):Promise<Match>=>{
  signal.throwIfAborted();
  const key=JSON.stringify([name.trim(),caption,options.approximate??false,options.allowVolume??false]);
  const prior=matches.get(key);
  if(prior){
   const match=await prior;signal.throwIfAborted();
   await reuse(name,{resolution:match.resolution??null},'shared');
   return match;
  }
  const pending=resolve(admin,name,caption,signal,options);
  matches.set(key,pending);
  return pending;
 };
}
