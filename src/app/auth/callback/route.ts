import {captureAuthAttribution} from '@/lib/sharing/attribution-auth';
import {sharedReturnTo,withSharedReturn,withReturnNotice} from '@/lib/auth/shared-return';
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
  const returnTo=sharedReturnTo(url.searchParams.get("returnTo"));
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
        new URL(withSharedReturn(`/welcome?error=${encodeURIComponent("Sign-in failed. Try again.")}`,returnTo), request.url)
      );
    }
    let destination='/';
    const isAnonymousJoin=url.searchParams.get('flow')==='anonymous-join';
    const expectedJoinId=isAnonymousJoin?request.cookies.get('mfa-anonymous-join')?.value:undefined;
    let mayApplyExchange=!expectedJoinId;
    let verifiedId: string | undefined;
    let handle='';
    try {
      const {data:{user},error:identityError}=await supabase.auth.getUser();
      if(identityError||!user)throw new Error('Session could not be verified');
      verifiedId=user.id;
      handle=pendingHandle(user.user_metadata?.pending_handle);
      if(url.searchParams.get('flow')==='anonymous-join'){
        if(expectedJoinId&&expectedJoinId!==user.id)throw new Error('Join session identity changed');
        mayApplyExchange=true;
        const owned=await createAdminClient().from('anonymous_meal_reservations').select('user_id').eq('user_id',user.id).maybeSingle();
        if(owned.error||owned.data?.user_id!==user.id)throw new Error('Join reservation unavailable');
        // Do not finish a null-handle placeholder or set a password before the
        // person returns to the explicit join form with this verified session.
        destination='/join';
      }else{
      const profile=await ensureInitialProfile(createAdminClient(),user.id,handle);
      destination=profile.created?withSharedReturn('/follow-people',returnTo):(withReturnNotice(returnTo)??'/');
      }
    }catch(error){
      // Once identity is verified, retain the exchanged session and recover the
      // missing profile instead of sending the person through sign-in again.
      const locale=resolveLocale(request.cookies.get('lang')?.value,request.headers.get('accept-language'));
      const t=await getTranslations({locale,namespace:'auth'});
      destination=verifiedId&&url.searchParams.get('flow')==='anonymous-join'
        ? '/join?error=identity'
        : verifiedId
        ? '/choose-handle?handle='+encodeURIComponent(handle)+'&error='+encodeURIComponent(t(firstHandleFailureKey(error instanceof InitialProfileFailure?error.message:'')))
        : '/welcome?error='+encodeURIComponent(t('signinFailure'));
    }
    if(verifiedId&&!isAnonymousJoin&&mayApplyExchange)await captureAuthAttribution(verifiedId);
    if(destination.startsWith('/choose-handle?')||destination.startsWith('/welcome?'))destination=withSharedReturn(destination,returnTo);
    const response = NextResponse.redirect(new URL(destination, request.url));
    // A pending join must positively verify its expected identity before any
    // exchanged Auth cookies can replace the browser's original meal session.
    for (const { name, value, options } of (mayApplyExchange?cookieStore:[])) {
      response.cookies.set(name, value, options);
    }
    if(mayApplyExchange&&isAnonymousJoin){
      response.cookies.set('mfa-anonymous-join','',{path:'/auth/callback',httpOnly:true,sameSite:'lax',secure:url.protocol==='https:',maxAge:0});
    }
    return response;
  }
  const message = url.searchParams.get("error") === "access_denied"
    ? "Sign-in was cancelled."
    : "Sign-in failed. Try again.";
  return NextResponse.redirect(new URL(withSharedReturn(`/welcome?error=${encodeURIComponent(message)}`,returnTo), request.url));
}
