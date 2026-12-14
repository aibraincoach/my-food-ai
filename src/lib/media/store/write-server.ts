import 'server-only';
import type {SupabaseClient} from '@supabase/supabase-js';
import type {MediaStore} from './types';
import {userMediaStore} from './supabase';
import {serviceMediaStore,streamingUserMediaStore} from './supabase-server';
import {DualMediaWriteFailure,isDualMediaWriteFailure} from './dual-write';
import type {S3MediaConfig} from './s3-server';

export function mediaDualWriteEnabled():boolean {
  const mode=process.env.MEDIA_WRITE_MODE??'supabase';
  if(mode==='supabase')return false;
  if(mode==='dual')return true;
  throw Error('Invalid media write mode');
}
let mirror:Promise<MediaStore>|undefined;
let mirrorConfig:string|undefined;
export async function configuredR2MediaStore():Promise<MediaStore> {
  const account=process.env.R2_ACCOUNT_ID,bucket=process.env.R2_BUCKET,accessKeyId=process.env.R2_ACCESS_KEY_ID,secretAccessKey=process.env.R2_SECRET_ACCESS_KEY;
  if(!account||!/^[a-f0-9]{32}$/.test(account)||!bucket||!accessKeyId||!secretAccessKey)throw Error('Dual media configuration is incomplete');
  const endpoint=process.env.R2_ENDPOINT?.trim()||`https://${account}.r2.cloudflarestorage.com`;
  const host=new URL(endpoint).hostname;
  if(![`${account}.r2.cloudflarestorage.com`,`${account}.eu.r2.cloudflarestorage.com`].includes(host))throw Error('R2 endpoint does not match configured account');
  const config:S3MediaConfig={mode:'r2',endpoint,bucket,credentials:{accessKeyId,secretAccessKey}};
  // Configuration is immutable for a deployment. Never silently reuse a client
  // for a different bucket/key, or close one that an in-flight write is using.
  const key=JSON.stringify(config);
  if(mirrorConfig!==undefined&&mirrorConfig!==key)throw Error('Media configuration changed; deploy a new process');
  if(!mirror){mirrorConfig=key;mirror=import('./s3-server').then(({createS3MediaStore})=>createS3MediaStore(config,{kind:'service'})).catch(cause=>{mirror=undefined;throw cause;});}
  return mirror;
}
function origin():string {
  const value=process.env.NEXT_PUBLIC_SUPABASE_URL;if(!value)throw Error('Primary media origin is missing');return value;
}
export async function serviceWriteMediaStore(client:SupabaseClient):Promise<MediaStore> {
  if(!mediaDualWriteEnabled())return serviceMediaStore(client);
  try {
  const key=process.env.SUPABASE_SECRET_KEY;if(!key)throw Error('Primary media service credential is missing');
  const primary=serviceMediaStore(client,{origin:origin(),headers:{apikey:key,Authorization:`Bearer ${key}`}});
  const {dualWriteMediaStore}=await import('./dual-write');
  return dualWriteMediaStore(primary,await configuredR2MediaStore());
  } catch(cause) {if(isDualMediaWriteFailure(cause))throw cause;throw new DualMediaWriteFailure('mirror','configuration',cause);}
}
export async function userWriteMediaStore(client:SupabaseClient,userId:string):Promise<Omit<MediaStore,'get'>> {
  if(!mediaDualWriteEnabled())return userMediaStore(client,userId);
  try {
  const {data:{session}}=await client.auth.getSession();
  const key=process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if(!key||!session?.access_token||session.user.id!==userId)throw Error('Primary media writer session is missing');
  const primary=streamingUserMediaStore(client,userId,{origin:origin(),headers:{apikey:key,Authorization:`Bearer ${session.access_token}`}});
  const {dualWriteMediaStore}=await import('./dual-write');
  return dualWriteMediaStore(primary,await configuredR2MediaStore());
  } catch(cause) {if(isDualMediaWriteFailure(cause))throw cause;throw new DualMediaWriteFailure('mirror','configuration',cause);}
}

export async function mirrorLoadedOriginal(client:SupabaseClient,path:string,bytes:Uint8Array):Promise<string|null> {
  if(!mediaDualWriteEnabled())return null;
  try {
  const {createHash}=await import('node:crypto');
  const {mirrorLoadedMedia}=await import('./dual-write');
  const result=await mirrorLoadedMedia(serviceMediaStore(client),await configuredR2MediaStore(),path,bytes,{contentType:'image/jpeg',upsert:false});
  if(result.error)throw result.error;
  return createHash('sha256').update(bytes).digest('hex');
  } catch(cause) {if(isDualMediaWriteFailure(cause))throw cause;throw new DualMediaWriteFailure('mirror','configuration',cause);}
}

/** Mirrors an object the browser uploaded straight to the primary (the meal's
 * .feed.jpg). Create-only and byte-verified; an absent primary object is skipped. */
export async function mirrorPrimaryCopy(client:SupabaseClient,path:string,read_options:{maxBytes:number;signal:AbortSignal}):Promise<void> {
  if(!mediaDualWriteEnabled())return;
  const primary=serviceMediaStore(client);
  const read=await primary.download(path,read_options);
  if(read.error?.kind==='missing')return;
  if(read.error)throw new DualMediaWriteFailure('primary','read',read.error);
  try {
  const {mirrorLoadedMedia}=await import('./dual-write');
  const result=await mirrorLoadedMedia(primary,await configuredR2MediaStore(),path,new Uint8Array(await read.data.arrayBuffer()),{contentType:'image/jpeg',upsert:false});
  if(result.error)throw result.error;
  } catch(cause) {if(isDualMediaWriteFailure(cause))throw cause;throw new DualMediaWriteFailure('mirror','configuration',cause);}
}
