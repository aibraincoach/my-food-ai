import type {SupabaseClient} from '@supabase/supabase-js';
import type {AuthError} from './error-codes';
import {validEmail} from './valid-email';

/** Signing in and creating an account: plain values in, the person or a named failure out. Cookies, the bot check and redirects belong to the caller. */
export type EntryResult={ok:true;userId:string}|{ok:false;error:AuthError};
type Auth=Pick<SupabaseClient['auth'],'signInWithPassword'|'signUp'|'getUser'|'signOut'>;
type ServiceError={code?:string;status?:number;message?:string};
export const PASSWORD_MIN_LENGTH=8;
const captchaFailed=(error:ServiceError)=>error.code==='captcha_failed'||Boolean(error.message?.toLowerCase().includes('captcha'));
const limited=(error:ServiceError)=>error.code==='over_request_rate_limit'||error.code==='over_email_send_rate_limit'||error.status===429;
// No answer, or an answer that the service itself is down.
const unreachable=(error:ServiceError)=>error.status===0||(error.status??0)>=500;
const failed=(error:AuthError):EntryResult=>({ok:false,error});

export async function signInWithEmail(auth:Auth,{email,password,captchaToken}:{email:string;password:string;captchaToken?:string}):Promise<EntryResult>{
 let result;
 try{result=await auth.signInWithPassword({email,password,...(captchaToken?{options:{captchaToken}}:{})});}
 catch{return failed('unreachable');}
 const {data,error}=result;
 // An email without an account and a wrong password come back as the same failure, and stay the same here.
 if(error)return failed(captchaFailed(error)?'checkFailure':error.code==='invalid_credentials'?'credentialsMismatch':error.code==='email_not_confirmed'?'confirmEmail':limited(error)?'tooManyAttempts':unreachable(error)?'unreachable':'signinFailure');
 return data?.user?.id?{ok:true,userId:data.user.id}:failed('signinFailure');
}

export async function createEmailAccount(auth:Auth,{email,password,captchaToken,emailRedirectTo}:{email:string;password:string;captchaToken?:string;emailRedirectTo:string}):Promise<EntryResult>{
 if(!validEmail(email))return failed('validEmail');
 if(password.length<PASSWORD_MIN_LENGTH)return failed('passwordLength');
 let result;
 try{result=await auth.signUp({email,password,options:{emailRedirectTo,...(captchaToken?{captchaToken}:{})}});}
 catch{return failed('unreachable');}
 const {data,error}=result;
 if(error||!data.user){
  console.error('Sign-up failed:',error?.code??'no_user');
  // An email that already has an account gets the general sentence.
  return failed(!error?'signupFailure':captchaFailed(error)?'checkFailure':error.code==='weak_password'?'weakPassword':error.code==='email_address_invalid'?'validEmail':limited(error)?'tooManyAttempts':unreachable(error)?'unreachable':'signupFailure');
 }
 if(!data.session)return failed('confirmOrSignIn');
 // A returned user id alone is no authority: the session that came with it must belong to the same person.
 let verified:string|undefined;
 try{const {data:who,error:unverified}=await auth.getUser();if(!unverified)verified=who.user?.id;}
 catch{console.error('Sign-up session verification failed.');}
 if(!verified||verified!==data.session.user.id||verified!==data.user.id){
  const {error:kept}=await auth.signOut({scope:'local'});
  if(kept)throw new Error('The session could not be ended.');
  return failed('signupFailure');
 }
 return {ok:true,userId:verified};
}
