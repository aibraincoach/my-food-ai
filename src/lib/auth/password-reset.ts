"use server";
import {abortSignals} from '@/lib/cancellation';
import {withAuthError,type AuthError} from '@/lib/auth/error-codes';

import {headers} from 'next/headers';
import {redirect} from 'next/navigation';
import {createClient} from '@/lib/supabase/server';
import {hasHandle} from '@/lib/auth/has-handle';
import {recoverySession} from '@/lib/auth/recovery-session';
import {authRedirectOrigin} from '@/lib/auth/redirect-origin';

function fail(path:string,error:AuthError):never{
  redirect(withAuthError(path,error));
}
export async function requestPasswordReset(form:FormData):Promise<void>{
  const email=String(form.get('email')??'').trim();
  if(!email)fail('/reset-password','enterEmail');
  if(email.length>254||!/^\S+@\S+\.\S+$/.test(email))fail('/reset-password','validEmail');
  // Next's server-action boundary checks Origin against Host before this runs.
  // Missing/invalid origins fail; no guessed host or alternate redirect route.
  const origin=authRedirectOrigin((await headers()).get('origin'));
  if(!origin)fail('/reset-password','openAppForEmail');
  const token=form.get('h-captcha-response');
  let failed=false;
  try{
    const supabase=await createClient(abortSignals.timeout(8000));
    const {error}=await supabase.auth.resetPasswordForEmail(email,{
      redirectTo:`${origin}/auth/password-reset`,
      ...(typeof token==='string'&&token.trim()?{captchaToken:token.trim()}:{}),
    });
    failed=Boolean(error);
  }catch{failed=true;}
  if(failed)fail('/reset-password','resetFailure');
  // No account lookup or address echo: this is identical for existing/absent users.
  redirect('/reset-password?sent=1');
}
export async function updatePassword(form:FormData):Promise<void>{
  const password=String(form.get('password')??'');
  if(password.length<8)fail('/new-password','passwordLength');
  let failed=false,missingUser=false,home=true;
  try{
    const supabase=await createClient(abortSignals.timeout(8000));
    const {data:{user},error:identityError}=await supabase.auth.getUser();
    if(identityError)throw identityError;
    const {data:claimsData,error:claimsError}=await supabase.auth.getClaims();
    if(!user||claimsError||!recoverySession(claimsData?.claims))missingUser=true;
    else{
      const {error}=await supabase.auth.updateUser({password});
      failed=Boolean(error);
      if(!failed)home=await hasHandle(supabase,user.id);
    }
  }catch{failed=true;}
  if(missingUser)fail('/reset-password','invalidReset');
  if(failed)fail('/new-password','passwordFailure');
  redirect(home?'/':'/choose-handle');
}
