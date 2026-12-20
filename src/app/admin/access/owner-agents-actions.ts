'use server';
import {revalidatePath} from 'next/cache';
import {requireConsoleOwner} from '@/lib/admin/owner';
import {createAdminClient} from '@/lib/supabase/admin';
import {createToken,revokeToken,AgentError} from '@/lib/agents/tokens';
import {isUuid} from '@/lib/posts/items';
/** #1807 owner-only connection actions. A non-owner admin gets 404 from the
 * shared console-owner guard before any token is created, listed or revoked. */
export async function createOwnerAgentAction(name:string){
 const {user}=await requireConsoleOwner();
 try{
  const result=await createToken(user.id,name,createAdminClient(),'read_only','owner');
  revalidatePath('/admin/access');
  return result;
 }catch(error){return {message_code:error instanceof AgentError?error.message_code:'route_e9844fc0e758'};}
}
export async function revokeOwnerAgentAction(id:string){
 const {user}=await requireConsoleOwner();
 if(!isUuid(id))return {message_code:'route_4441b4b45947'};
 const db=createAdminClient();
 try{
  const {data,error}=await db.from('agent_tokens').select('id').eq('id',id).eq('user_id',user.id).eq('access_kind','owner').maybeSingle();
  if(error)return {message_code:'route_55b90e3fb6ef'};
  if(!data)return {message_code:'route_4441b4b45947'};
  await revokeToken(db,id);
  revalidatePath('/admin/access');
  return {ok:true};
 }catch(error){return {message_code:error instanceof AgentError?error.message_code:'route_55b90e3fb6ef'};}
}
