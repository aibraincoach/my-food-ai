import 'server-only';
import type {SupabaseClient} from '@supabase/supabase-js';
import {abortSignals} from '@/lib/cancellation';
import {serviceMediaStore} from './supabase-server';
import {configuredR2MediaStore} from './write-server';
import {validateMediaModes} from './read-mode';
import {sweepR2PrimaryBatch,type RetirementRow} from './retire-primary';

export async function primaryRetirementStores(db:SupabaseClient) {
 const origin=process.env.NEXT_PUBLIC_SUPABASE_URL,key=process.env.SUPABASE_SECRET_KEY;
 if(!origin||!key)throw Error('Primary retirement configuration is incomplete');
 return {
  source:serviceMediaStore(db,{origin,headers:{apikey:key,Authorization:'Bearer '+key}}),
  destination:await configuredR2MediaStore(),
  clearRetries:async(paths:readonly string[])=>{const {error}=await db.from('r2_primary_staging_retry').delete().in('path',[...paths]).abortSignal(abortSignals.timeout(15000));if(error)throw Error('Primary staging retry could not be cleared');},
  async certificate(path:string){
   const {data,error}=await db.from('media_r2_copy').select('bytes,sha256').eq('path',path).abortSignal(abortSignals.timeout(15000)).maybeSingle();
   if(error)throw Error('Retirement certificate could not be read');return data;
  },
  async inspect(paths:readonly string[]):Promise<RetirementRow[]>{
   const {data,error}=await db.rpc('inspect_r2_primary_retirement',{p_paths:[...paths]}).abortSignal(abortSignals.timeout(15000));
   if(error||!Array.isArray(data))throw Error('Primary retirement state could not be read');return data;
  },
 };
}
export async function sweepPrimaryStaging(db:SupabaseClient) {
 if(process.env.MEDIA_WRITE_MODE!=='r2-only')return;
 validateMediaModes(process.env.MEDIA_READ_MODE,process.env.MEDIA_WRITE_MODE);
 const {data,error}=await db.rpc('list_r2_primary_staging').abortSignal(abortSignals.timeout(15000));
 if(error||!Array.isArray(data)||data.some(path=>typeof path!=='string')||data.length>25)throw Error('Primary staging sweep could not be planned');
 if(!data.length)return;
 return sweepR2PrimaryBatch(data,{...await primaryRetirementStores(db),signal:abortSignals.timeout(120000),record:async()=>{},
  failRetry:async(path,error)=>{const result=await db.rpc('fail_r2_primary_staging',{p_path:path,p_error:error}).abortSignal(abortSignals.timeout(15000));if(result.error)throw Error('Staging failure could not be recorded');},
 });
}

/** Only called after a committed publication's primary deletion failed. */
export async function recordFailedPrimaryStaging(db:SupabaseClient,paths:string[]) {
 const {createHash}=await import('node:crypto');
 const {verifyMediaObject}=await import('./verify-object');
 const stores=await primaryRetirementStores(db),signal=abortSignals.timeout(120000);
 for(const path of paths){
  const source=await stores.source.get(path,{maxBytes:20*1024*1024,signal});
  if(source.error?.kind==='missing')continue;
  if(source.error)throw Error('Failed staging could not be certified');
  const body=new Uint8Array(await source.data.arrayBuffer());
  const copy={path,bytes:body.length,sha256:createHash('sha256').update(body).digest('hex')};
  const verified=await verifyMediaObject(stores.destination,{owner:path.split('/')[0],...copy},'mirror',signal);
  if(verified.error)throw Error('Failed staging R2 copy could not be verified');
  await db.from('media_r2_copy').insert(copy).abortSignal(signal);
  const certificate=await stores.certificate(path);
  if(!certificate||certificate.bytes!==copy.bytes||certificate.sha256!==copy.sha256)throw Error('Failed staging certificate differs');
  const pending=await db.from('r2_primary_staging_retry').upsert({path},{onConflict:'path',ignoreDuplicates:true}).abortSignal(signal);
  if(pending.error)throw Error('Failed staging retry could not be recorded');
 }
}

export async function clearRemovedPrimaryRetries(db:SupabaseClient,paths:string[]) {
 const {error}=await db.from('r2_primary_staging_retry').delete().in('path',paths).abortSignal(abortSignals.timeout(15000));
 if(error)throw Error('Removed primary staging retry could not be cleared');
}
