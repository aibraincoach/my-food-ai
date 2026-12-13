import {MEAL_ATTACHMENT_PHOTO_LIMIT} from '@/lib/posts/attachment-limit';
import 'server-only';
import type {SupabaseClient} from '@supabase/supabase-js';
import {readPhotoScreen,type PhotoScreenAccess} from '@/lib/moderation/photo-screen-read';
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export type PhotoDescriptor={id:string;storage_path:string;kind:string;post_id:string;photo_secret:string;screen:PhotoScreenAccess;posts:{visibility:string;deleted_at:string|null}|null};
/** The shared photo policy used by public, social and future R2 serving. A
 * link holder uses the separate hash-checked /s read, never this public path. */
export async function photoForAccess(admin:SupabaseClient,access:{kind:'public';mediaId:string;secret:string}|{kind:'viewer';postId:string;position:number;db:SupabaseClient;actorId:string}):Promise<PhotoDescriptor|null>{
 if(access.kind==='public'&&!UUID.test(access.mediaId))return null;
 if(access.kind==='viewer'){
  if(!UUID.test(access.postId)||!Number.isSafeInteger(access.position)||access.position<0||access.position>=MEAL_ATTACHMENT_PHOTO_LIMIT)return null;
  const permission=await access.db.rpc('can_view_post',{p_post_id:access.postId});if(permission.error)throw new Error('Photo access unavailable');if(permission.data!==true)return null;
 }
 let query=admin.from('post_media').select('id,storage_path,kind,post_id,photo_secret,posts!inner(visibility,deleted_at)').eq('kind','photo');
 query=access.kind==='public'?query.eq('id',access.mediaId):query.eq('post_id',access.postId).order('position').order('id').range(access.position,access.position);
 const {data,error}=await query.maybeSingle();if(error)throw new Error('Photo access unavailable');if(!data)return null;
 const photo=data as unknown as PhotoDescriptor;if(!photo.posts||photo.posts.deleted_at!==null)return null;
 if(access.kind==='public'&&(photo.posts.visibility!=='everyone'||photo.photo_secret!==access.secret))return null;
 if(!UUID.test(photo.id??'')||!UUID.test(photo.post_id??''))return null;
 const screen=await readPhotoScreen(admin,photo.post_id,photo.id,access.kind==='viewer'?access.actorId:null);
 return screen?{...photo,screen}:null;
}
export function ownerPhotoIdentityMatches(owner:string,viewer:string){return UUID.test(owner)&&owner===viewer;}

/** Called only with a descriptor returned by the hash-checked link read. */
export async function linkPhotoDescriptor(admin:SupabaseClient,postId:string,mediaId:string):Promise<{path:string;screen:PhotoScreenAccess}|null>{
 if(!UUID.test(postId)||!UUID.test(mediaId))return null;
 const {data,error}=await admin.from('post_media').select('storage_path').eq('id',mediaId).eq('post_id',postId).eq('kind','photo').maybeSingle();
 if(error)throw new Error('Photo access unavailable');if(!data?.storage_path)return null;
 const screen=await readPhotoScreen(admin,postId,mediaId);
 return screen?{path:data.storage_path,screen}:null;
}
