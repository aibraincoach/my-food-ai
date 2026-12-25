'use server';
import {revalidatePath} from 'next/cache';
import {requireConsoleOwner} from '@/lib/admin/owner';
import {createAdminClient} from '@/lib/supabase/admin';
import {createToken,revokeOwnerToken,AgentError} from '@/lib/agents/tokens';
import {OWNER_CONNECTIONS_OPEN} from '@/lib/agents/owner-connection';
import {isUuid} from '@/lib/posts/items';
import {capUser} from '@/lib/limits/user-cap';
/** #1807 owner-only connection actions. A non-owner admin gets 404 from the
 * shared console-owner guard before any token is created, listed or revoked. */
export async function createOwnerAgentAction(name:string){
 const {user}=await requireConsoleOwner();
 if(!OWNER_CONNECTIONS_OPEN)return {message_code:'route_e9844fc0e758'};
 if(await capUser(user.id,'agent_connection'))return {message_code:'route_e4b3b1ea79cb'};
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
  const result=await revokeOwnerToken(db,{userId:user.id,tokenId:id});
  if(!result.ok)return {message_code:result.reason==='not_found'?'route_4441b4b45947':'route_55b90e3fb6ef'};
  revalidatePath('/admin/access');
  return {ok:true};
 }catch(error){return {message_code:error instanceof AgentError?error.message_code:'route_55b90e3fb6ef'};}
}
