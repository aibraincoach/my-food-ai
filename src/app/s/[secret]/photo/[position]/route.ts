import {createAdminClient} from '@/lib/supabase/admin';
import {after} from 'next/server';
import {photoScreenIdentity,samePhotoScreen} from '@/lib/moderation/photo-screen-read';
import {abortSignals} from '@/lib/cancellation';
import {linkPhotoDescriptor} from '@/lib/media/photo-access';
import {readLinkMeal} from '@/lib/sharing/link-read';
import {LINK_HEADERS,linkFailure} from '@/lib/sharing/capability';
import {storedSharpPhoto} from '@/lib/posts/stored-photo';
export const maxDuration=30;
export async function GET(request:Request,{params}:{params:Promise<{secret:string;position:string}>}){
 const {secret,position}=await params;if(!/^(0|[1-9][0-9]{0,2})$/.test(position))return linkFailure(404);
 const read=await readLinkMeal(request,secret);if(read.status!==200)return linkFailure(read.status);
 const photo=read.meal.photos[Number(position)];if(!photo)return linkFailure(404);
 const photoPost=photo.post_id??read.meal.id;
 try{const access=await linkPhotoDescriptor(read.db,photoPost,photo.media_id);if(!access)return linkFailure(404);const signal=abortSignals.any([request.signal,abortSignals.timeout(8000)]),bytes=await storedSharpPhoto(read.db,access.path,1200,{apikey:process.env.SUPABASE_SECRET_KEY!,Authorization:'Bearer '+process.env.SUPABASE_SECRET_KEY!},signal,{kind:'service'},photoScreenIdentity(access.screen),{defer:after,client:signal=>createAdminClient(signal)});
 const refreshed=await readLinkMeal(request,secret);if(refreshed.status!==200)return linkFailure(refreshed.status);if(refreshed.meal.id!==read.meal.id||!refreshed.meal.photos.some(value=>value.media_id===photo.media_id&&(value.post_id??refreshed.meal.id)===photoPost))return linkFailure(404);const current=await linkPhotoDescriptor(read.db,photoPost,photo.media_id);if(!current||current.path!==access.path||!samePhotoScreen(access.screen,current.screen))return linkFailure(404);signal.throwIfAborted();
 return new Response(new Uint8Array(bytes),{headers:{...LINK_HEADERS,'Content-Type':'image/webp'}});
 }catch{return linkFailure(503);}
}
