import {abortSignals} from '@/lib/cancellation';
import 'server-only';
import type {SupabaseClient} from '@supabase/supabase-js';
import {createAdminClient} from '@/lib/supabase/admin';
import type {CardItem} from '@/lib/pipeline/card-data';
import {validShareSecret,shareSecretHash,linkLookupKeys} from './capability';
export type LinkMeal={id:string;caption:string;eaten_at:string;show_name:boolean;handle:string|null;avatar_url:string|null;photos:{media_id:string;width:number|null;height:number|null}[];items:CardItem[]};
export type LinkRead={status:200;meal:LinkMeal;db:SupabaseClient}|{status:404|429|503};
/** A separate, service-only capability path. Never calls the Everyone RPC. */
export async function readLinkMeal(request:Request,secret:string,db?:SupabaseClient,countLookup=true):Promise<LinkRead>{
 if(!validShareSecret(secret))return {status:404};
 try{
  const client=db??createAdminClient(abortSignals.timeout(8000));
  const read=countLookup?await client.rpc('read_limited_meal_share',{p_sha256:await shareSecretHash(secret),...await linkLookupKeys(request,secret)}):await client.rpc('read_meal_share_link',{p_sha256:await shareSecretHash(secret)});
  if(read.error)throw new Error('Lookup unavailable');
  if(countLookup){if(read.data?.status===429)return {status:429};if(read.data?.status===404)return {status:404};if(read.data?.status!==200)throw new Error('Invalid lookup response');}
  else if(!read.data)return {status:404};
  const row=(countLookup?read.data.meal:read.data) as LinkMeal;
  if(typeof row.id!=='string'||typeof row.caption!=='string'||typeof row.show_name!=='boolean'||!Array.isArray(row.photos)||row.photos.length>32||!Array.isArray(row.items)||row.items.length>200)throw new Error('Invalid link meal');
  // No raw owner id, path, hash, ciphertext or hidden name is in this DTO.
  return {status:200,db:client,meal:{id:row.id,caption:row.caption,eaten_at:row.eaten_at,show_name:row.show_name,
   handle:row.show_name?row.handle:null,avatar_url:row.show_name?row.avatar_url:null,
   photos:row.photos.map(photo=>({media_id:photo.media_id,width:photo.width,height:photo.height})),items:row.items}};

 }catch{return {status:503};}
}
