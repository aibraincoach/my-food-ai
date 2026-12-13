import 'server-only';
import type {SupabaseClient} from '@supabase/supabase-js';
import type {ScreenedPhotoIdentity} from './screened-photo';
export type PhotoScreenAccess = {mode:'legacy'} | {mode:'inspect';generation:string;sha256:string|null} | {mode:'screened';generation:string;sha256:string};
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SHA256=/^[a-f0-9]{64}$/;

/** Supplied actors are trusted server session identities, never request data.
 * The service-only RPC checks poster/actual-owner exceptions itself. */
export async function readPhotoScreen(admin:SupabaseClient,postId:string,mediaId:string,actor:string|null=null):Promise<PhotoScreenAccess|null>{
 const {data,error}=await admin.rpc('read_photo_screen',{p_post_id:postId,p_media_id:mediaId,p_actor:actor});
 if(error)throw Error('Photo screening access unavailable');
 if(data===null)return null;
 if(data?.mode==='legacy')return{mode:'legacy'};
 if(!UUID.test(data?.generation??''))throw Error('Invalid photo screening generation');
 if(data?.mode==='inspect'&&actor!==null&&(data.sha256===null||SHA256.test(data.sha256)))return{mode:'inspect',generation:data.generation,sha256:data.sha256};
 if(data?.mode==='screened'&&SHA256.test(data.sha256??''))return{mode:'screened',generation:data.generation,sha256:data.sha256};
 throw Error('Invalid photo screening access');
}
export function photoScreenIdentity(screen:PhotoScreenAccess):ScreenedPhotoIdentity|undefined{
 return screen.mode==='screened'?{generation:screen.generation,sha256:screen.sha256}:undefined;
}
export function samePhotoScreen(before:PhotoScreenAccess,after:PhotoScreenAccess|null):boolean{
 return after!==null&&JSON.stringify(before)===JSON.stringify(after);
}
