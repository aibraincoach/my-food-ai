"use server";
import {captureAuthAttribution} from '@/lib/sharing/attribution-auth';
import {sharedReturnTo,withSharedReturn,withReturnNotice} from '@/lib/auth/shared-return';

import {SITE_URL} from '@/lib/brand';
import {getTranslations} from 'next-intl/server';
import {headers} from 'next/headers';
import {authRedirectOrigin} from '@/lib/auth/redirect-origin';
import {ensureInitialProfile,InitialProfileFailure} from '@/lib/auth/initial-profile';
import {normalizeHandle} from '@/lib/auth/handle';
import {firstHandleFailureKey} from '@/lib/auth/first-profile';

import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { endCurrentSession } from "@/lib/auth/end-session";

function fail(path: string, message: string, returnTo?:string|null): never {
  redirect(withSharedReturn(`${path}?error=${encodeURIComponent(message)}`,returnTo));
}

export type SignUpState = {error:string|null;email:string;handle:string;handleError:string|null};
type AuthMessageKey=keyof typeof import('../../../messages/en.json')['auth'];
function signUpMessage(t:(key:AuthMessageKey)=>string,error:{code?:string;status?:number;message?:string}|null):string {
  if (error?.code==='captcha_failed' || error?.message?.toLowerCase().includes('captcha')) return t('completeCheck');
  if (error?.code==='weak_password') return t('weakPassword');
  if (error?.code==='email_address_invalid') return t('validEmail');
  if (error?.code==='over_email_send_rate_limit' || error?.code==='over_request_rate_limit' || error?.status===429) return t('tooManyRequests');
  return t('signupFailure');
}
export async function signUp(_previous:SignUpState, formData: FormData): Promise<SignUpState> {
  const t=await getTranslations('auth');
  const returnTo=sharedReturnTo(formData.get('returnTo'));
  const email = String(formData.get("email") ?? "");
  const password = String(formData.get("password") ?? "");
  const typedHandle = String(formData.get("handle") ?? "");
  const handle=normalizeHandle(typedHandle);
  const failure=(error:string,handleError:string|null=null):SignUpState=>({error:handleError?null:error,email,handle:typedHandle,handleError});
  if(!handle)return failure(t('handleLength'),t('handleLength'));
  const origin = authRedirectOrigin((await headers()).get('origin'));
  if (!origin) return failure(t('openAppForEmail',{site:SITE_URL}));
  const captchaToken = formData.get("h-captcha-response");
  const options = {
    emailRedirectTo: withSharedReturn(`${origin}/auth/callback`,returnTo),
    data: {pending_handle:handle},
    ...(typeof captchaToken === 'string' && captchaToken.trim() ? {captchaToken: captchaToken.trim()} : {}),
  };
  const supabase = await createClient();
  const { data, error } = await supabase.auth.signUp({ email, password, options });
  if (error || !data.user) {
    console.error("Sign-up failed:",error?.code??"no_user");
    return failure(signUpMessage(t,error));
  }
  // Only safe email and handle fields return on failure. The password stays in the
  // existing client input; it is never echoed, persisted or put in an address.
  if (!data.session) {
    return failure(t('confirmOrSignIn'));
  }
  // A returned user id alone is not authority to assign that account a handle.
  // Verify the session issued by sign-up before making the one profile write.
  let verifiedId: string | undefined;
  try {
    const { data: verified, error: verificationError } = await supabase.auth.getUser();
    if (!verificationError) verifiedId = verified.user?.id;
  } catch {
    console.error("Sign-up session verification failed.");
  }
  if (!verifiedId || verifiedId !== data.session.user.id || verifiedId !== data.user.id) {
    await endCurrentSession(supabase.auth);
    return failure(signUpMessage(t,null));
  }
  let profileMessage: string | null = null;
  try {
    await ensureInitialProfile(createAdminClient(),verifiedId,handle);
  } catch (error) {
    console.error("Sign-up profile failed: request_failure");
    profileMessage = t(firstHandleFailureKey(error instanceof InitialProfileFailure?error.message:''));
  }
  if (profileMessage) {
    // The returned Auth id is never permission to delete an account (#1302).
    // Keep the verified session and open the existing signed-in recovery form.
    // Returning signup state here strands an account that Auth already created.
    redirect(withSharedReturn('/choose-handle?handle='+encodeURIComponent(handle)+'&error='+encodeURIComponent(profileMessage),returnTo));
  }
  await captureAuthAttribution(verifiedId);
  redirect(withSharedReturn('/follow-people',returnTo));
}

export async function signInWithFeedback(formData: FormData): Promise<string> {
  const t=await getTranslations('auth');
  const returnTo=sharedReturnTo(formData.get('returnTo'));
  const email = String(formData.get("email") ?? "");
  const password = String(formData.get("password") ?? "");
  const captchaToken = formData.get("h-captcha-response");
  const options = typeof captchaToken === "string" && captchaToken.trim() ? { captchaToken: captchaToken.trim() } : undefined;
  const supabase = await createClient();
  const { data, error } = await supabase.auth.signInWithPassword({ email, password, ...(options ? { options } : {}) });
  if (error) return error.message.toLowerCase().includes("captcha") ? t('completeCheck')
    : error.code === "invalid_credentials" ? t('credentialsMismatch')
    : error.code === "email_not_confirmed" ? t('confirmEmail')
    : error.code === "over_request_rate_limit" || error.status === 429 ? t('tooManyAttempts')
    : t('signinFailure');
  if(data?.user?.id)await captureAuthAttribution(data.user.id);
  redirect(withReturnNotice(returnTo)??"/");
}

export async function signIn(formData: FormData): Promise<void> {
  const message = await signInWithFeedback(formData);
  fail("/welcome", message, sharedReturnTo(formData.get('returnTo')));
}

export async function signOut() {
  const supabase = await createClient();
  await endCurrentSession(supabase.auth);
  redirect("/welcome");
}

export async function chooseHandle(formData: FormData): Promise<void> {
  const t=await getTranslations('auth');
  const returnTo=sharedReturnTo(formData.get('returnTo'));
  const supabase = await createClient();
  const {data: {user}, error} = await supabase.auth.getUser();
  if (error || !user) redirect(withSharedReturn('/welcome',returnTo));
  const {saveFirstHandle} = await import('@/lib/auth/first-profile');
  const message = await saveFirstHandle(createAdminClient(), user.id, String(formData.get('handle') ?? ''));
  if (message) {
    redirect(withSharedReturn('/choose-handle?handle='+encodeURIComponent(String(formData.get('handle')??''))+'&error='+encodeURIComponent(t(firstHandleFailureKey(message))),returnTo));
  }
  await captureAuthAttribution(user.id);
  redirect(withSharedReturn('/follow-people',returnTo));
}
