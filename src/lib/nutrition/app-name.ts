import type {NutritionGap} from '@/lib/nutrition/totals';
import type {NutritionTranslator} from '@/i18n/nutrition';
import {parseUnavailable,UNAVAILABLE_DETAIL_MAX_LENGTH} from '@/lib/fdc/unavailable';
export type AppName={key:'wineLabelUnreadable'}|{key:'unknownCocktail';name:string};
export function readAppName(value:unknown):AppName|null {
 if(!value||typeof value!=='object'||Array.isArray(value))return null;
 const row=value as Record<string,unknown>;
 if(row.key==='wineLabelUnreadable')return{key:row.key};
 return row.key==='unknownCocktail'&&typeof row.name==='string'&&row.name.length>0&&row.name.length<=UNAVAILABLE_DETAIL_MAX_LENGTH?{key:row.key,name:row.name}:null;
}
export type ItemNameSource={name:string;source_ref?:unknown;resolution?:unknown;appName?:unknown};
export function itemAppName(item:ItemNameSource):AppName|null {
 // Feed projection owns this validated descriptor; null means stored/typed text.
 if(Object.hasOwn(item,'appName'))return readAppName(item.appName);
 const reason=parseUnavailable(item.source_ref);
 if(reason?.code==='unknown_cocktail')return readAppName({key:'unknownCocktail',name:reason.detail});
 if(reason?.code==='wine_label_unreadable')return{key:'wineLabelUnreadable'};
 const resolution=item.resolution as {name?:unknown;displayName?:unknown}|null|undefined;
 return resolution?.name===item.name?readAppName(resolution.displayName):null;
}
export function displayAppName(app:AppName|null|undefined,fallback:string,t:NutritionTranslator):string {
 return app?.key==='wineLabelUnreadable'?t('appWineLabelUnreadable'):app?.key==='unknownCocktail'?t('appUnknownCocktail',{name:app.name}):fallback;
}
export function displayItemName(item:ItemNameSource,t:NutritionTranslator):string {return displayAppName(itemAppName(item),item.name,t);}

// Totals group missing nutrients by stored name. Presentation must retain every
// distinct item identity, including a person typing the same English literal.
export type AppNamedGap=NutritionGap&{appName?:AppName};
export function appNamedGaps(gaps:NutritionGap[],items:ItemNameSource[]):AppNamedGap[]{
 return gaps.flatMap(gap=>{
  const identities=new Map<string,AppName|null>();
  for(const item of items.filter(item=>item.name===gap.name)){
   const app=itemAppName(item);identities.set(JSON.stringify(app),app);
  }
  return identities.size?[...identities.values()].map(app=>({...gap,...(app?{appName:app}:{})})):[gap];
 });
}
export function displayNamedGaps(gaps:AppNamedGap[],t:NutritionTranslator):NutritionGap[]{
 const seen=new Set<string>();
 return gaps.flatMap(gap=>{
  const name=displayAppName(gap.appName,gap.name,t),key=JSON.stringify([name,gap.nutrients]);
  if(seen.has(key))return[];seen.add(key);
  return[{name,nutrients:gap.nutrients}];
 });
}
