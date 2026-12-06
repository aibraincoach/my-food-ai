import 'server-only';
import type {SupabaseClient} from '@supabase/supabase-js';
import {mediaPathAllowed} from '@/lib/media/store/types';

export type VerifiedMediaCopy = {path:string;sha256:string;bytes:number;verified_at:string};
export type MediaStoreChoice = {kind:'supabase'} | {kind:'r2';copy:VerifiedMediaCopy};

/** Call only after the existing owner/audience/capability checks authorize path.
 * Catalog errors fail visibly. A recorded R2 failure must never retry Supabase.
 */
export async function chooseMediaStores(admin:SupabaseClient,paths:readonly string[]):Promise<Map<string,MediaStoreChoice>>{
 const unique=[...new Set(paths)];if(unique.length>1000)throw new Error('Too many media paths');
 for(const path of unique)if(!mediaPathAllowed({kind:'service'},path)||path.includes('%'))throw new Error('Invalid media path.');
 const choices=new Map<string,MediaStoreChoice>(unique.map(path=>[path,{kind:'supabase'}]));if(!unique.length)return choices;
 const {data,error}=await admin.rpc('read_media_r2_copies',{p_paths:unique});
 if(error)throw new Error('Media copy catalog could not be read.',{cause:error});
 if(!Array.isArray(data))throw new Error('Invalid media copy catalog response');
 const seen=new Set<string>();for(const row of data){
  if(!choices.has(row.path)||seen.has(row.path)||!/^[0-9a-f]{64}$/.test(row.sha256)||!Number.isSafeInteger(row.bytes)||row.bytes<0||!Number.isFinite(Date.parse(row.verified_at)))throw new Error('Invalid media copy certificate.');
  seen.add(row.path);choices.set(row.path,{kind:'r2',copy:row});
 }
 return choices;
}
export async function chooseMediaStore(admin:SupabaseClient,path:string):Promise<MediaStoreChoice>{return (await chooseMediaStores(admin,[path])).get(path)!;}
