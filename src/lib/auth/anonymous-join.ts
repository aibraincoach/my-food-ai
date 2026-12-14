import type {SupabaseClient} from '@supabase/supabase-js';
import {normalizeHandle} from './handle';
import {isConfirmedAccount} from '@/lib/auth/confirmed-account';

export type AnonymousJoinResult =
  | {ok:true;userId:string}
  | {ok:false;reason:'identity'|'handle'|'taken'|'unavailable'};

/** Link email to the verified guest session. Never create another user or retain a password. */
export async function beginAnonymousJoin(
  db:SupabaseClient,email:string,typedHandle:string,emailRedirectTo:string,expectedUserId?:string,
):Promise<AnonymousJoinResult>{
  const handle=normalizeHandle(typedHandle);
  if(!handle)return {ok:false,reason:'handle'};
  try{
    const {data:{user},error}=await db.auth.getUser();
    if(error||!user||user.is_anonymous!==true||expectedUserId!==undefined&&user.id!==expectedUserId)return {ok:false,reason:'identity'};
    const linked=await db.auth.updateUser({email,data:{pending_handle:handle}}, {emailRedirectTo});
    if(linked.error||linked.data.user?.id!==user.id)return {ok:false,reason:'unavailable'};
    return {ok:true,userId:user.id};
  }catch{return {ok:false,reason:'unavailable'};}
}

/** The id must come from the verified current session, never a submitted field. */
export async function completeJoinedPlaceholder(
  admin:SupabaseClient,userId:string,typedHandle:string,
):Promise<AnonymousJoinResult>{
  const handle=normalizeHandle(typedHandle);
  if(!handle)return {ok:false,reason:'handle'};
  try{
    const identity=await admin.auth.admin.getUserById(userId);
    const user=identity.data.user;
    if(identity.error||!user||user.id!==userId||!isConfirmedAccount(user)){
      return {ok:false,reason:'identity'};
    }
    // The conditional write cannot rename an existing profile, even if another
    // callback completes the placeholder between this request's awaits.
    const result=await admin.from('profiles').update({handle}).eq('id',userId)
      .is('handle',null).select('id,handle').maybeSingle();
    if(result.error?.code==='23505')return {ok:false,reason:'taken'};
    if(result.error)return {ok:false,reason:'unavailable'};
    if(result.data?.id===userId&&result.data.handle===handle)return {ok:true,userId};
    // A lost acknowledgement of the same chosen handle is safe to reconcile;
    // a different handle is never overwritten or silently accepted.
    const current=await admin.from('profiles').select('id,handle').eq('id',userId).maybeSingle();
    if(!current.error&&current.data?.id===userId&&current.data.handle===handle)return {ok:true,userId};
    return {ok:false,reason:'unavailable'};
  }catch{return {ok:false,reason:'unavailable'};}
}
