import 'server-only';
import type {SupabaseClient} from '@supabase/supabase-js';
import {mediaPathAllowed} from '@/lib/media/store/types';

export type VerifiedMediaCopy = {path:string;sha256:string;bytes:number;verified_at:string};
export type MediaStoreChoice = {kind:'supabase'} | {kind:'r2';copy:VerifiedMediaCopy};

/** Call only after the existing owner/audience/capability checks authorize path.
 * Catalog errors fail visibly. A recorded R2 failure must never retry Supabase.
 */
export async function chooseMediaStore(admin:SupabaseClient,path:string):Promise<MediaStoreChoice>{
 if(!mediaPathAllowed({kind:'service'},path)||path.includes('%'))throw new Error('Invalid media path.');
 const {data,error}=await admin.from('media_r2_copy').select('path,sha256,bytes,verified_at').eq('path',path).maybeSingle();
 if(error)throw new Error('Media copy catalog could not be read.',{cause:error});
 if(!data)return{kind:'supabase'};
 if(data.path!==path||!/^[0-9a-f]{64}$/.test(data.sha256)||!Number.isSafeInteger(data.bytes)||data.bytes<0||!Number.isFinite(Date.parse(data.verified_at)))throw new Error('Invalid media copy certificate.');
 return{kind:'r2',copy:data};
}
