import {readAppName,type AppName} from './app-name';
import {readWineMetadata,type WineMetadata} from '@/lib/intake/wine-label';
import {FOOD_MATCH_VERSION} from '@/lib/fdc/version';

export type NutritionResolution = {source:'selected'|'copied';name:string;matcherVersion:string;reference:string;wine?:WineMetadata;displayName?:AppName};
const reference = (value:unknown):value is string => typeof value==='string'&&(/^[1-9]\d*$/.test(value)||/^mext:\d{5}$/.test(value));
export function selectedResolution(name:string,sourceRef:string):NutritionResolution|null {
 return reference(sourceRef)?{source:'selected',name,matcherVersion:FOOD_MATCH_VERSION,reference:sourceRef}:null;
}
export function readResolution(value:unknown):NutritionResolution|null {
 if(!value||typeof value!=='object'||Array.isArray(value))return null;
 const row=value as Record<string,unknown>;
 return (row.source==='selected'||row.source==='copied')&&typeof row.name==='string'&&Boolean(row.name.trim())&&typeof row.matcherVersion==='string'&&reference(row.reference)
  ?{source:row.source,name:row.name,matcherVersion:row.matcherVersion,reference:row.reference,...(readAppName(row.displayName)?{displayName:readAppName(row.displayName)!}:{}),...(readWineMetadata(row.wine)?{wine:readWineMetadata(row.wine)!}:{})}:null;
}
export function copiedResolution(value:unknown):NutritionResolution|null {
 const row=readResolution(value);return row?{...row,source:'copied'}:null;
}
export function resolutionTrusted(value:unknown,name:string,sourceRef:unknown):boolean {
 const row=readResolution(value);
 return Boolean(row&&row.matcherVersion===FOOD_MATCH_VERSION&&row.reference===sourceRef&&row.name.trim().toLowerCase()===name.trim().toLowerCase());
}
