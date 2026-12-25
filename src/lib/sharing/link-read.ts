import {reportedShareFailure,reportShareReadFailure,type ShareStep} from './diagnostics';
import {abortSignals} from '@/lib/cancellation';
import 'server-only';
import type {SupabaseClient} from '@supabase/supabase-js';
import {createAdminClient} from '@/lib/supabase/admin';
import type {CardItem} from '@/lib/pipeline/card-data';
import {numbersOf,type SharedNumbers} from '@/lib/social/shared-numbers';
import {validShareSecret,shareSecretHash,linkLookupKeys} from './capability';
export type LinkMeal={id:string;caption:string;eaten_at:string;show_name:boolean;handle:string|null;avatar_url:string|null;photos:{media_id:string;post_id?:string;width:number|null;height:number|null}[];items:CardItem[];numbers:SharedNumbers;waitsForPhoto:boolean};
export type LinkRead={status:200;meal:LinkMeal;db:SupabaseClient}|{status:404|429|503};
/** A separate, service-only capability path. Never calls the Everyone RPC. */
export async function readLinkMeal(request:Request,secret:string,db?:SupabaseClient,countLookup=true):Promise<LinkRead>{
 if(!validShareSecret(secret))return {status:404};
 let step:ShareStep='admin_client';
 try{
  if(!db&&(typeof process.env.SUPABASE_SECRET_KEY!=='string'||process.env.SUPABASE_SECRET_KEY.length<32))throw reportedShareFailure('key','not_configured');
  const client=db??createAdminClient(abortSignals.timeout(8000));
  step='secret_digest';const p_sha256=await shareSecretHash(secret);
  step='lookup_keys';const keys=countLookup?await linkLookupKeys(request,secret):null;
  step='rpc';const read=countLookup?await client.rpc('read_limited_meal_share',{p_sha256,...keys}):await client.rpc('read_meal_share_link',{p_sha256});
  if(read.error)throw new Error('Lookup unavailable');
  step='dto_validation';
  if(countLookup){if(read.data?.status===429)return {status:429};if(read.data?.status===404)return {status:404};if(read.data?.status!==200)throw new Error('Invalid lookup response');}
  else if(!read.data)return {status:404};
  const row=(countLookup?read.data.meal:read.data) as LinkMeal&{pending_photos?:unknown};
  if(typeof row.id!=='string'||typeof row.caption!=='string'||typeof row.show_name!=='boolean'||!Array.isArray(row.photos)||row.photos.length>200||!Array.isArray(row.items)||row.items.length>2000)throw new Error('Invalid link meal');
  if(row.photos.some(photo=>!photo||typeof photo.media_id!=='string'||(photo.post_id!==undefined&&typeof photo.post_id!=='string')))throw new Error('Invalid link meal');
  // No raw owner id, path, hash, ciphertext or hidden name is in this DTO.
  return {status:200,db:client,meal:{id:row.id,caption:row.caption,eaten_at:row.eaten_at,show_name:row.show_name,
   handle:row.show_name?row.handle:null,avatar_url:row.show_name?row.avatar_url:null,
   photos:row.photos.map(photo=>({media_id:photo.media_id,...(photo.post_id?{post_id:photo.post_id}:{}),width:photo.width,height:photo.height})),items:row.items,
   numbers:numbersOf(row),waitsForPhoto:!row.photos.length&&Array.isArray(row.pending_photos)&&row.pending_photos.length>0}};

 }catch(error){reportShareReadFailure(error,step);return {status:503};}
}
