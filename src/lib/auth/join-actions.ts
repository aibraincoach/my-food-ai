"use server";
import {captureAuthAttribution} from '@/lib/sharing/attribution-auth';
import {cookies,headers} from 'next/headers';
import {getTranslations} from 'next-intl/server';
import {redirect} from 'next/navigation';
import {createClient} from '@/lib/supabase/server';
import {createAdminClient} from '@/lib/supabase/admin';
import {authRedirectOrigin} from './redirect-origin';
import {beginAnonymousJoin,completeJoinedPlaceholder} from './anonymous-join';
import {normalizeHandle} from './handle';
import {isConfirmedAccount} from '@/lib/auth/confirmed-account';

export type JoinState={error:string|null;notice:string|null;email:string;handle:string;handleError:string|null;revision:number};
export async function joinAnonymous(previous:JoinState,form:FormData):Promise<JoinState>{
 const t=await getTranslations('auth');
 const email=String(form.get('email')??'').trim(),typedHandle=String(form.get('handle')??'');
 const handle=normalizeHandle(typedHandle);
 const state=(error:string|null,notice:string|null=null,handleError:string|null=null):JoinState=>({error,notice,email,handle:typedHandle,handleError,revision:previous.revision+1});
 if(!handle)return state(null,null,t('handleLength'));
 try{
 const db=await createClient(),admin=createAdminClient();
 const {data:{user},error}=await db.auth.getUser();
 if(error||!user)return state(t('joinIdentity'));
 // This path completes an actual first-meal account, never a submitted UID or
 // an ordinary account that happened to open the join address.
 const reservation=await admin.from('anonymous_meal_reservations').select('user_id').eq('user_id',user.id).maybeSingle();
 if(reservation.error||reservation.data?.user_id!==user.id)return state(t('joinIdentity'));
 if(user.is_anonymous===true){
  const origin=authRedirectOrigin((await headers()).get('origin'));
  if(!origin)return state(t('joinFailure'));
  const result=await beginAnonymousJoin(db,email,handle,origin+'/auth/callback?flow=anonymous-join',user.id);
  if(!result.ok)return state(t(result.reason==='handle'?'handleLength':'joinFailure'));
  (await cookies()).set('mfa-anonymous-join',user.id,{httpOnly:true,secure:origin.startsWith('https:'),sameSite:'lax',path:'/auth/callback',maxAge:3600});
  // In particular, do not read/store/echo the submitted password while email
  // verification is pending. The existing client field is cleared on revision.
  return state(null,t('joinConfirmEmail'));
 }
 if(!isConfirmedAccount(user)||user.email?.toLowerCase()!==email.toLowerCase())return state(t('joinIdentity'));
 const completed=await completeJoinedPlaceholder(admin,user.id,handle);
 if(!completed.ok)return state(completed.reason==='taken'?t('takenHandle'):t('joinFailure'),null,completed.reason==='taken'?t('takenHandle'):null);
 const verified=await db.auth.getUser();
 if(verified.error||verified.data.user?.id!==user.id||verified.data.user.is_anonymous!==false)return state(t('joinIdentity'));
 await captureAuthAttribution(user.id);
 }catch{return state(t('joinFailure'));}
 // Credential setup and later changes both use the existing verified recovery
 // flow. A surviving meal receipt is ownership evidence, not password authority.
 // In particular, do not accept or write the join form's password here.
 redirect('/reset-password');
}
