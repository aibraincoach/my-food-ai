import {serviceMediaStore} from '@/lib/media/store/supabase-server';
import {createAdminClient} from '@/lib/supabase/admin';
import {avatarStoragePath} from '@/lib/profile/avatar-url';
const FILE=/^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})_([a-f0-9]{32})\.webp$/i;
const fail=(status:number)=>new Response(null,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
export async function GET(request:Request,{params}:{params:Promise<{file:string}>}){
 const match=FILE.exec((await params).file);if(!match||new URL(request.url).search)return fail(404);
 try{
  const db=createAdminClient();
  // The address contains a media identity and secret, never an account id.
  // Only the server resolves that capability to a private storage path.
  const profile=await db.from('profiles').select('id').eq('avatar_media_id',match[1]).eq('avatar_secret',match[2]).maybeSingle();
  if(profile.error)return fail(503);if(!profile.data)return fail(404);
  const image=await serviceMediaStore(db).download(avatarStoragePath(profile.data.id,match[1],256));
  if(image.error||!image.data)return fail(404);
  return new Response(await image.data.arrayBuffer(),{headers:{'Content-Type':'image/webp','X-Robots-Tag':'noindex, nofollow','Cache-Control':'public, max-age=86400, immutable','X-Content-Type-Options':'nosniff'}});
 }catch{return fail(503);}
}
