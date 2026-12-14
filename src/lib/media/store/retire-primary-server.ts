import 'server-only';
import type {SupabaseClient} from '@supabase/supabase-js';
import {abortSignals} from '@/lib/cancellation';
import {serviceMediaStore} from './supabase-server';
import {configuredR2MediaStore} from './write-server';
import {validateMediaModes} from './read-mode';
import {retireR2PrimaryBatch,type RetirementRow} from './retire-primary';

export async function primaryRetirementStores(db:SupabaseClient) {
 const origin=process.env.NEXT_PUBLIC_SUPABASE_URL,key=process.env.SUPABASE_SECRET_KEY;
 if(!origin||!key)throw Error('Primary retirement configuration is incomplete');
 return {
  source:serviceMediaStore(db,{origin,headers:{apikey:key,Authorization:'Bearer '+key}}),
  destination:await configuredR2MediaStore(),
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
 return retireR2PrimaryBatch(data,{...await primaryRetirementStores(db),signal:abortSignals.timeout(120000),record:async()=>{}});
}
