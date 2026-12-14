import 'server-only';
import type {SupabaseClient} from '@supabase/supabase-js';
import type {MediaStore,MediaPrincipal} from './types';
import {userMediaStore} from './supabase';
import {serviceMediaStore,streamingUserMediaStore} from './supabase-server';
import {DualMediaWriteFailure,isDualMediaWriteFailure} from './dual-write';
import {validateMediaModes} from './read-mode';
import type {S3MediaConfig,S3MediaStore} from './s3-server';

export function mediaDualWriteEnabled():boolean {
  return validateMediaModes(process.env.MEDIA_READ_MODE,process.env.MEDIA_WRITE_MODE).writeMode!=='supabase';
}
let mirror:Promise<S3MediaStore>|undefined;
let mirrorConfig:string|undefined;
export async function configuredR2MediaStore(principal:MediaPrincipal={kind:'service'}):Promise<S3MediaStore> {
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
  const base=await mirror;
  return principal.kind==='service'?base:base.scoped(principal);
}
function origin():string {
  const value=process.env.NEXT_PUBLIC_SUPABASE_URL;if(!value)throw Error('Primary media origin is missing');return value;
}
export async function serviceWriteMediaStore(client:SupabaseClient,staging=false):Promise<MediaStore> {
  if(!mediaDualWriteEnabled())return serviceMediaStore(client);
  try {
  const key=process.env.SUPABASE_SECRET_KEY;if(!key)throw Error('Primary media service credential is missing');
  const primary=serviceMediaStore(client,{origin:origin(),headers:{apikey:key,Authorization:`Bearer ${key}`}});
  const {dualWriteMediaStore}=await import('./dual-write');
  const r2=await configuredR2MediaStore();
  if(process.env.MEDIA_WRITE_MODE==='r2-only'){const modes=await import('./r2-only');return staging?modes.r2CleanupMediaStore(primary,r2):modes.r2OnlyMediaStore(primary,r2);}
  return dualWriteMediaStore(primary,r2);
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
  const r2=await configuredR2MediaStore({kind:'user',userId});
  if(process.env.MEDIA_WRITE_MODE==='r2-only')return (await import('./r2-only')).r2OnlyMediaStore(primary,r2);
  return dualWriteMediaStore(primary,r2);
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
 * .feed.jpg). Create-only and byte-verified; publish requires its originals. */
export async function mirrorPrimaryCopy(client:SupabaseClient,path:string,read_options:{maxBytes:number;signal:AbortSignal;required?:boolean}):Promise<void> {
  if(!mediaDualWriteEnabled())return;
  const primary=serviceMediaStore(client);
  if(process.env.MEDIA_WRITE_MODE==='r2-only'){
    // Published/retried paths already live on R2; only a new browser stage needs primary bytes.
    const existing=await (await configuredR2MediaStore()).head(path,{signal:read_options.signal});
    if(!existing.error){if(existing.data.bytes<1||existing.data.bytes>read_options.maxBytes)throw new DualMediaWriteFailure('mirror','metadata',Error('Invalid mirror size'));return;}
    if(existing.error.kind!=='missing')throw new DualMediaWriteFailure('mirror','read',existing.error);
  }
  const read=await primary.download(path,read_options);
  if(read.error?.kind==='missing'&&!read_options.required)return;
  if(read.error)throw new DualMediaWriteFailure('primary','read',read.error);
  try {
  const {mirrorLoadedMedia}=await import('./dual-write');
  const result=await mirrorLoadedMedia(primary,await configuredR2MediaStore(),path,new Uint8Array(await read.data.arrayBuffer()),{contentType:'image/jpeg',upsert:false});
  if(result.error)throw result.error;
  } catch(cause) {if(isDualMediaWriteFailure(cause))throw cause;throw new DualMediaWriteFailure('mirror','configuration',cause);}
}

/** Called only after the publication RPC committed and every R2 copy verified. */
export async function retirePrimaryCopies(client:SupabaseClient,paths:string[]):Promise<void> {
 if(process.env.MEDIA_WRITE_MODE!=='r2-only'||!paths.length)return;
 const removed=await serviceMediaStore(client).remove([...new Set(paths)]);
 if(removed.error){
  try{await (await import('./retire-primary-server')).recordFailedPrimaryStaging(client,[...new Set(paths)]);}
  catch{console.error('Failed primary staging retry could not be recorded');}
  throw new DualMediaWriteFailure('primary','staging-delete',removed.error);
 }
 try{await (await import('./retire-primary-server')).clearRemovedPrimaryRetries(client,[...new Set(paths)]);}
 catch{console.error('Removed primary staging retry could not be cleared');}
}
