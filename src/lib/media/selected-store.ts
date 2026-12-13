import 'server-only';
import type{SupabaseClient}from'@supabase/supabase-js';
import{chooseMediaStores,type MediaStoreChoice}from'./verified-copy';
import{MediaFailure,type MediaResult,type MediaStore}from'./store/types';
export type MediaReadStores=Readonly<{supabase:MediaStore;r2:MediaStore}>;
/** One instance per request, created after route access checks. Selection of a
 * path is shared by reads and signing for that request, including in-flight work.
 * No signed URL belongs in logs or a shared cache; response: private, no-store.
 */
export function selectedMediaForRequest(admin:SupabaseClient,stores:MediaReadStores){
 const choices=new Map<string,Promise<Map<string,MediaStoreChoice>>>();
 const prepare=(paths:readonly string[])=>{
  const missing=[...new Set(paths)].filter(path=>!choices.has(path));
  if(missing.length){const batch=chooseMediaStores(admin,missing);for(const path of missing)choices.set(path,batch);}
  return Promise.all([...new Set(paths.map(path=>choices.get(path)!))]);
 };
 const choose=async(path:string)=>{await prepare([path]);return (await choices.get(path)!).get(path)!;};
 return{
  async prepare(paths:readonly string[]){await prepare(paths);},
  async read(path:string,options:{maxBytes:number;signal:AbortSignal}):Promise<MediaResult<Response>>{
   if(!Number.isSafeInteger(options.maxBytes)||options.maxBytes<1)return{data:null,error:new MediaFailure('failed','Invalid media byte bound')};
   const choice=await choose(path);
   if(choice.kind==='r2'&&choice.copy.bytes>options.maxBytes)return{data:null,error:new MediaFailure('failed','Media exceeds the requested byte bound')};
   const result=await stores[choice.kind].get(path,options);
   if(choice.kind!=='r2'||result.error?.kind!=='missing'||options.signal.aborted)return result;
   console.error('Verified R2 media object is missing');
   return stores.supabase.get(path,options);
  },
  async sign(path:string):Promise<MediaResult<{signedUrl:string}>>{
   const choice=await choose(path);return stores[choice.kind].signGet(path,60);
  },
 };
}
