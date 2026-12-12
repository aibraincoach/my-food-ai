import 'server-only';
import type {SupabaseClient} from '@supabase/supabase-js';
import {adminUuid} from './content-projection';
import {readPhotoScreen,samePhotoScreen} from '@/lib/moderation/photo-screen-read';
import {photoInputDigest,screenedPhotoSource} from '@/lib/moderation/screened-photo';
import {isOwnedPhotoPath} from '@/lib/media/paths';

/** Called only after the existing live owner role check and audited photo
 * authorization. The receipt identifies this original response buffer itself. */
export async function inspectOriginalPhoto(admin:SupabaseClient,actor:string,post:string,media:string,path:string,read:()=>Promise<{bytes:Uint8Array;type:string}>){
 const currentPath=async()=>{
  const {data,error}=await admin.from('post_media').select('storage_path,posts!inner(user_id)').eq('id',media).eq('post_id',post).eq('kind','photo').maybeSingle();
  const author=(data?.posts as unknown as {user_id?:unknown}|null)?.user_id;
  if(error||data?.storage_path!==path||typeof author!=='string'||!isOwnedPhotoPath(path,author,post))throw Error('Photo inspection path changed');
 };
 const before=await readPhotoScreen(admin,post,media,actor);
 if(!before)throw Error('Photo unavailable');
 await currentPath();
 const raw=await read(),bytes=Uint8Array.from(raw.bytes);
 const current=await readPhotoScreen(admin,post,media,actor);
 if(!samePhotoScreen(before,current))throw Error('Photo changed during inspection');
 await currentPath();
 if(before.mode==='legacy')return{bytes,type:raw.type,inspection:null};
 if(before.mode!=='inspect')throw Error('Owner inspection unavailable');
 const sha256=photoInputDigest(bytes);
 const {data,error}=await admin.rpc('record_photo_inspection',{
  p_actor:actor,p_post:post,p_media:media,p_generation:before.generation,p_sha256:sha256,
 });
 if(error||!adminUuid(data))throw Error('Photo inspection changed or could not be recorded');
 return{bytes,type:raw.type,inspection:{id:data,generation:before.generation,sha256}};
}

/** Outside admins have no screening bypass. Only historical photos and the
 * poster's own inspection mode retain their explicit original-byte exception. */
export async function readOrdinaryAdminPhoto(admin:SupabaseClient,actor:string,post:string,media:string,path:string,read:()=>Promise<{bytes:Uint8Array;type:string}>){
 const access=async()=>{
  const {data:profile,error:roleError}=await admin.from('profiles').select('role').eq('id',actor).maybeSingle();
  if(roleError||!['admin','owner'].includes(profile?.role??''))throw Error('Admin access changed');
  const {data,error}=await admin.from('post_media').select('storage_path,posts!inner(user_id)').eq('id',media).eq('post_id',post).eq('kind','photo').maybeSingle();
  const author=(data?.posts as unknown as {user_id?:unknown}|null)?.user_id;
  if(error||data?.storage_path!==path||typeof author!=='string'||!isOwnedPhotoPath(path,author,post))throw Error('Photo path changed');
  const screen=await readPhotoScreen(admin,post,media,actor);
  if(!screen||screen.mode==='inspect'&&actor!==author&&profile?.role!=='owner')throw Error('Photo unavailable');
  return screen;
 };
 const before=await access(),raw=await read();
 const bytes=before.mode==='screened'?Uint8Array.from(screenedPhotoSource(raw.bytes,before)):Uint8Array.from(raw.bytes);
 const current=await access();
 if(!samePhotoScreen(before,current))throw Error('Photo changed during admin read');
 return{bytes,type:raw.type,inspection:null};
}
