import {downloadAuthorizedAvatar} from '@/lib/media/store/read-server';
import {mediaReadFailureStatus} from '@/lib/media/store/types';
import {createAdminClient} from '@/lib/supabase/admin';
import {avatarStoragePath,storedAvatarVariant,AVATAR_VARIANTS} from '@/lib/profile/avatar-url';
const FILE=/^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})_([a-f0-9]{32})\.webp$/i;
const fail=(status:number)=>new Response(null,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
export async function GET(request:Request,{params}:{params:Promise<{file:string}>}){
 const match=FILE.exec((await params).file),query=new URL(request.url).searchParams;
 const size=query.get('size');
 if(!match||[...query.keys()].some(key=>key!=='size')||query.getAll('size').length>1||(size!==null&&size!=='96'&&size!==String(AVATAR_VARIANTS[0])))return fail(404);
 try{
  const db=createAdminClient();
  // The address contains a media identity and secret, never an account id.
  // Only the server resolves that capability to a private storage path.
  const profile=await db.from('profiles').select('id,avatar_large_px,avatar_size_media_id').eq('avatar_media_id',match[1]).eq('avatar_secret',match[2]).maybeSingle();
  if(profile.error)return fail(503);if(!profile.data)return fail(404);
  const image=await downloadAuthorizedAvatar(db,avatarStoragePath(profile.data.id,match[1],storedAvatarVariant(size==='96'?96:AVATAR_VARIANTS[0],profile.data.avatar_large_px,match[1],profile.data.avatar_size_media_id)),request.signal);
  if(image.error)return fail(mediaReadFailureStatus(image.error));if(!image.data)return fail(404);
  return new Response(await image.data.arrayBuffer(),{headers:{'Content-Type':'image/webp','X-Robots-Tag':'noindex, nofollow','Cache-Control':'public, max-age=86400, immutable','X-Content-Type-Options':'nosniff'}});
 }catch{return fail(503);}
}
