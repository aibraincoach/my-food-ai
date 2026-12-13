import type {SupabaseClient} from '@supabase/supabase-js';
import {createAdminClient} from '@/lib/supabase/admin';
/** Whether this person already has a live connection for this client. */
export async function hasLiveConnection(userId:string,clientId:string,db:SupabaseClient=createAdminClient()):Promise<boolean>{
  const {data,error}=await db.from('oauth_refresh').select('agent_token_id,agent_tokens!inner(user_id,revoked_at)')
    .eq('client_id',clientId).eq('agent_tokens.user_id',userId).is('agent_tokens.revoked_at',null).limit(1);
  if(error)throw new Error('Connection lookup failed');
  return Boolean(data?.length);
}
