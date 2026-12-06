import 'server-only';
import {randomUUID} from 'node:crypto';
import type {SupabaseClient} from '@supabase/supabase-js';

/** userId must come from a verified Auth session, never submitted form data. */
export async function ensureInitialProfile(db:SupabaseClient,userId:string):Promise<{created:boolean}> {
 const {data,error}=await db.from('profiles').select('id').eq('id',userId).maybeSingle();
 if(error)throw error;
 if(data)return {created:false};
 // A separate random identity, with no email/name input and no password data.
 for(let attempt=0;attempt<3;attempt++){
  const handle=`member_${randomUUID().replaceAll('-','')}`;
  const {error:insertError}=await db.from('profiles').insert({id:userId,handle});
  if(!insertError)return {created:true};
  if(insertError.code!=='23505')throw insertError;
  // A concurrent request may have provisioned this same verified account.
  const existing=await db.from('profiles').select('id').eq('id',userId).maybeSingle();
  if(existing.error)throw existing.error;
  if(existing.data)return {created:false};
 }
 throw new Error('A unique initial handle could not be created.');
}
