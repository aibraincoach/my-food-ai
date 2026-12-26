"use server";
import {captureAuthAttribution} from '@/lib/sharing/attribution-auth';
import {sharedReturnTo,withSharedReturn,withReturnNotice} from '@/lib/auth/shared-return';

import {withAuthError,type AuthError} from '@/lib/auth/error-codes';
import {headers} from 'next/headers';
import {createEmailAccount,signInWithEmail} from '@/lib/auth/entry';
import {validEmail} from '@/lib/auth/valid-email';
import {entryMove,moveEntry,type EntryState} from '@/lib/auth/entry-steps';
import {clearEntryAnswer,keepEntryAnswer} from '@/lib/auth/entry-answer';
import {authRedirectOrigin} from '@/lib/auth/redirect-origin';
import {firstHandleFailureKey} from '@/lib/auth/first-profile';
import {hasHandle} from '@/lib/auth/has-handle';

import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { endCurrentSession } from "@/lib/auth/end-session";

function fail(path: string, error: AuthError, returnTo?:string|null): never {
  redirect(withSharedReturn(withAuthError(path,error),returnTo));
}

const text=(form:FormData,name:string)=>{const value=form.get(name);return typeof value==='string'?value:'';};
/** One action for every step. The form posts to it by itself, so it also works before the page's scripts have loaded. */
export async function enter(_previous:EntryState,form:FormData):Promise<EntryState>{
  await clearEntryAnswer();
  const state=await entered(form);
  // The page's own scripts send this header and draw the answer. A form the browser sent by itself needs a page to land on.
  if((await headers()).has('next-action'))return state;
  await keepEntryAnswer(state);
  const page=new URL(withSharedReturn(state.next==='create'?'/sign-up':'/sign-in',sharedReturnTo(form.get('returnTo'))),'http://page');
  page.searchParams.set('answered','1');
  redirect(page.pathname+page.search);
}
async function entered(form:FormData):Promise<EntryState>{
  const intent=text(form,'intent'),email=text(form,'email').trim(),password=text(form,'password');
  const next=text(form,'next')==='create'?'create' as const:'password' as const;
  const returnTo=sharedReturnTo(form.get('returnTo')),captchaToken=text(form,'h-captcha-response').trim()||undefined;
  const move=entryMove(intent);
  if(move)return moveEntry(move,{next,email:validEmail(email)?email:''});
  if(intent==='email')return validEmail(email)?{step:next,next,email,error:null}:{step:'email',next,email,error:'validEmail'};
  if(intent==='create'){
    const failure=(error:AuthError):EntryState=>({step:'create',next:'create',email,error});
    const origin=authRedirectOrigin((await headers()).get('origin'));
    if(!origin)return failure('openAppForEmail');
    const result=await createEmailAccount((await createClient()).auth,{email,password,captchaToken,emailRedirectTo:withSharedReturn(`${origin}/auth/callback`,returnTo)});
    if(!result.ok)return failure(result.error);
    // The account exists and its session is verified. Until a handle is chosen, every page leads back to this step.
    redirect(withSharedReturn('/choose-handle?new=1',returnTo));
  }
  const client=await createClient(),result=await signInWithEmail(client.auth,{email,password,captchaToken});
  if(!result.ok)return {step:'password',next:'password',email,error:result.error};
  await captureAuthAttribution(result.userId);
  if(!await hasHandle(client,result.userId))redirect(withSharedReturn('/choose-handle',returnTo));
  redirect(withReturnNotice(returnTo)??'/');
}

/** `entry`: from the last step of joining, back to its first one. */
export async function signOut(entry?: boolean) {
  const supabase = await createClient();
  await endCurrentSession(supabase.auth);
  await clearEntryAnswer();
  redirect(entry===true?"/sign-in":"/welcome");
}

export async function chooseHandle(formData: FormData): Promise<void> {
  const returnTo=sharedReturnTo(formData.get('returnTo'));
  const supabase = await createClient();
  const {data: {user}, error} = await supabase.auth.getUser();
  if (error || !user) redirect(withSharedReturn('/welcome',returnTo));
  const {saveFirstHandle} = await import('@/lib/auth/first-profile');
  const message = await saveFirstHandle(createAdminClient(), user.id, String(formData.get('handle') ?? ''));
  if (message) {
    fail('/choose-handle?handle='+encodeURIComponent(String(formData.get('handle')??''))+(formData.get('new')==='1'?'&new=1':''),firstHandleFailureKey(message),returnTo);
  }
  await captureAuthAttribution(user.id);
  redirect(withSharedReturn('/follow-people',returnTo));
}
