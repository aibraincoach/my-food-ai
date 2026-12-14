import type {SupabaseClient} from '@supabase/supabase-js';
import {createAdminClient} from '@/lib/supabase/admin';
/** Whether this person already has a live connection for this client: not
 * revoked, and its refresh token not expired. */
export async function hasLiveConnection(userId:string,clientId:string,db:SupabaseClient=createAdminClient()):Promise<boolean>{
  const {data,error}=await db.from('oauth_refresh').select('agent_token_id,agent_tokens!inner(user_id,revoked_at)')
    .eq('client_id',clientId).eq('agent_tokens.user_id',userId).is('agent_tokens.revoked_at',null)
    // A refresh token past its expiry can't be used: that connection is dead.
    .gt('expires_at',new Date().toISOString()).limit(1);
  if(error)throw Object.assign(new Error('Connection lookup failed'),{code:error.code});
  return Boolean(data?.length);
}
