'use server';
import {logCode} from '@/lib/oauth/log-code';
import {cookies} from 'next/headers';
import {createClient} from '@/lib/supabase/server';
import {approveAuthorization,checkAuthorizeRequest,denyAuthorization} from '@/lib/oauth/service';
import {PENDING_COOKIE,readPendingQuery} from '@/lib/oauth/pending';
import {CHATGPT_HOME} from '@/lib/oauth/client';
export type DecisionState={state:'idle'|'failed'}|{state:'approved'|'cancelled'|'invalid';to:string};
/** The person's decision. Server actions only accept same-origin posts; the
 * session, the guest rule and the whole request are checked again here. */
export async function decide(_previous:DecisionState,form:FormData):Promise<DecisionState>{
  const store=await cookies();
  const pending=readPendingQuery(store.get(PENDING_COOKIE)?.value);
  if(!pending)return {state:'invalid',to:CHATGPT_HOME};
  const db=await createClient();
  const {data:{user}}=await db.auth.getUser();
  if(!user||user.is_anonymous!==false)return {state:'invalid',to:CHATGPT_HOME};
  const check=await checkAuthorizeRequest(pending);
  if(!check.ok&&check.error==='temporarily_unavailable')return {state:'failed'};
  if(!check.ok){store.delete({name:PENDING_COOKIE,path:'/oauth'});return {state:'invalid',to:check.redirect??CHATGPT_HOME};}
  const decision=form.get('decision');
  if(decision==='deny'){store.delete({name:PENDING_COOKIE,path:'/oauth'});return {state:'cancelled',to:denyAuthorization(check.request)};}
  if(decision!=='approve')return {state:'failed'};
  try{
    const to=await approveAuthorization(user.id,check.request);
    store.delete({name:PENDING_COOKIE,path:'/oauth'});
    return {state:'approved',to};
  }catch(error){
    // A fixed line and the code only: the error may carry the request.
    console.error('OAuth approval failed:',logCode(error));
    return {state:'failed'};
  }
}
