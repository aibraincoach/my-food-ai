import {getTranslations} from 'next-intl/server';
import {resolveLocale} from '@/i18n/locales';
import {createAdminClient} from "@/lib/supabase/admin";
import {ensureInitialProfile,InitialProfileFailure} from "@/lib/auth/initial-profile";
import {firstHandleFailureKey} from "@/lib/auth/first-profile";
import {pendingHandle} from "@/lib/auth/pending-handle";
import { NextResponse, type NextRequest } from "next/server";
import { createServerClient } from "@supabase/ssr";

export async function GET(request: NextRequest) {
  const url = request.nextUrl.clone();
  const code = url.searchParams.get("code");
  if (code) {
    const cookieStore: { name: string; value: string; options?: object }[] = [];
    const supabase = createServerClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
      {
        cookies: {
          getAll() {
            return request.cookies.getAll();
          },
          setAll(cookiesToSet) {
            for (const cookie of cookiesToSet) {
              cookieStore.push(cookie);
            }
          },
        },
      }
    );
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (error) {
      return NextResponse.redirect(
        new URL(`/welcome?error=${encodeURIComponent("Sign-in failed. Try again.")}`, request.url)
      );
    }
    let destination='/';
    let verifiedId: string | undefined;
    let handle='';
    try {
      const {data:{user},error:identityError}=await supabase.auth.getUser();
      if(identityError||!user)throw new Error('Session could not be verified');
      verifiedId=user.id;
      handle=pendingHandle(user.user_metadata?.pending_handle);
      const profile=await ensureInitialProfile(createAdminClient(),user.id,handle);
      if(profile.created)destination='/first-meal';
    }catch(error){
      // Once identity is verified, retain the exchanged session and recover the
      // missing profile instead of sending the person through sign-in again.
      const locale=resolveLocale(request.cookies.get('lang')?.value,request.headers.get('accept-language'));
      const t=await getTranslations({locale,namespace:'auth'});
      destination=verifiedId
        ? '/choose-handle?handle='+encodeURIComponent(handle)+'&error='+encodeURIComponent(t(firstHandleFailureKey(error instanceof InitialProfileFailure?error.message:'')))
        : '/welcome?error='+encodeURIComponent(t('signinFailure'));
    }
    const response = NextResponse.redirect(new URL(destination, request.url));
    for (const { name, value, options } of cookieStore) {
      response.cookies.set(name, value, options);
    }
    return response;
  }
  const message = url.searchParams.get("error") === "access_denied"
    ? "Sign-in was cancelled."
    : "Sign-in failed. Try again.";
  return NextResponse.redirect(new URL(`/welcome?error=${encodeURIComponent(message)}`, request.url));
}
