import {wineMetadata} from '@/lib/intake/wine-label';
import type {NamedPost} from './analyze';
import {readAppName,type AppName} from '@/lib/nutrition/app-name';
import type {SupabaseClient} from '@supabase/supabase-js';
export type PendingItem={name:string;kcal:number|null;appName?:AppName};
export async function writePendingNames(admin:SupabaseClient,postId:string,names:Pick<PendingItem,'name'|'appName'>[],jobId?:string):Promise<void>{
 const {error}=await admin.rpc('write_pending_names',{p_post_id:postId,p_job_id:jobId??null,p_names:names.map(row=>({name:row.name,...(readAppName(row.appName)?{appName:readAppName(row.appName)!}:{}),kcal:null}))});
 if(error)console.error('Analysis progress could not be saved.');
}
export async function writePendingKcal(admin:SupabaseClient,postId:string,index:number,kcal:number|null,jobId?:string):Promise<void>{
 const {error}=await admin.rpc('write_pending_kcal',{p_post_id:postId,p_job_id:jobId??null,p_index:index,p_kcal:typeof kcal==='number'&&Number.isFinite(kcal)?kcal:null});
 if(error)console.error('Analysis progress could not be saved.');
}
export function readPendingItems(value:unknown):PendingItem[]{
 if(!Array.isArray(value))return [];
 return value.flatMap(row=>row&&typeof row.name==='string'&&row.name.trim()?[{name:row.name,...(readAppName(row.appName)?{appName:readAppName(row.appName)!}:{}),kcal:typeof row.kcal==='number'&&Number.isFinite(row.kcal)&&row.kcal>=0?row.kcal:null}]:[]);
}

// Both progress writers have structured identification, never infer from a name.
export function pendingNames(named:Pick<NamedPost,'regions'|'captionOnly'|'cocktail'>):Pick<PendingItem,'name'|'appName'>[]{
 return [...named.regions.flatMap(region=>region.item?[region.item]:[]),...named.captionOnly].map(item=>{
  const appName=readAppName(named.cocktail?.kind==='unknown'?{key:'unknownCocktail',name:named.cocktail.name}:item.wine&&!wineMetadata(item.wine).labelReadable?{key:'wineLabelUnreadable'}:null);
  return {name:item.name,...(appName?{appName}:{})};
 });
}
