import {after} from 'next/server';
import {photoScreenIdentity,samePhotoScreen} from '@/lib/moderation/photo-screen-read';
import {abortSignals} from '@/lib/cancellation';
import {createClient} from '@/lib/supabase/server';
import {createAdminClient} from '@/lib/supabase/admin';
import {photoForAccess} from '@/lib/media/photo-access';
import {storedSharpPhoto} from '@/lib/posts/stored-photo';
export const maxDuration=30;
const photoFile=/^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})_v2_1080\.webp$/;
const closed={'Cache-Control':'private, no-store','Vary':'Cookie','X-Content-Type-Options':'nosniff'};
export async function GET(request:Request,{params}:{params:Promise<{file:string}>}){
 try{
  const {file}=await params;
  const mediaId=photoFile.exec(file)?.[1];
  if(!mediaId)return new Response(null,{status:404,headers:closed});
  const signal=abortSignals.any([request.signal,abortSignals.timeout(8000)]),db=await createClient(signal),{data:{user}}=await db.auth.getUser();if(!user)return new Response(null,{status:404,headers:closed});
  const admin=createAdminClient(signal),photo=await photoForAccess(admin,{kind:'viewer',mediaId,db,actorId:user.id});if(!photo)return new Response(null,{status:404,headers:closed});
  const bytes=await storedSharpPhoto(admin,photo.storage_path,1080,{apikey:process.env.SUPABASE_SECRET_KEY!,Authorization:'Bearer '+process.env.SUPABASE_SECRET_KEY!},signal,{kind:'service'},photoScreenIdentity(photo.screen),{defer:after,client:signal=>createAdminClient(signal)});
  const current=await photoForAccess(admin,{kind:'viewer',mediaId,db,actorId:user.id});
  if(!current||current.storage_path!==photo.storage_path||!samePhotoScreen(photo.screen,current.screen))return new Response(null,{status:404,headers:closed});
  signal.throwIfAborted();
  return new Response(new Uint8Array(bytes),{headers:{...closed,'Content-Type':'image/webp'}});
 }catch{return new Response(null,{status:503,headers:closed});}
}
