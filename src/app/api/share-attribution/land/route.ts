import {NextResponse,type NextRequest} from 'next/server';
import {createServerClient} from '@supabase/ssr';
import {sessionCookieBridge} from '@/lib/auth/session-cookies';
import {isConfirmedAccount} from '@/lib/auth/confirmed-account';
import {abortSignals} from '@/lib/cancellation';
import {fetchWithSignals} from '@/lib/supabase/cancellable-fetch';
import {attributionActiveNavigation} from '@/lib/sharing/attribution-navigation';
import {captureAttribution} from '@/lib/sharing/attribution-server';
import {
  attributionTargetPath, ATTRIBUTION_TARGET_MAX, parseAttributionCookie, SHARE_ATTRIBUTION_COOKIE,
  SHARE_ATTRIBUTION_HEADERS, attributionCookieOptions, SHARE_ATTRIBUTION_HOP_COOKIE, attributionHopCookieOptions,
} from '@/lib/sharing/attribution';

export async function GET(request: NextRequest) {
  const to=request.nextUrl.searchParams.get('to');
  if (!to?.startsWith('/') || to.length>ATTRIBUTION_TARGET_MAX || request.nextUrl.searchParams.size!==1 ||
      !attributionTargetPath(to.split('?')[0])) {
    return new Response(null,{status:400,headers:SHARE_ATTRIBUTION_HEADERS});
  }
  const target=new URL(to,request.nextUrl.origin);
  if (target.origin!==request.nextUrl.origin || !attributionTargetPath(target.pathname) || target.searchParams.has('s') || target.hash) {
    return new Response(null,{status:400,headers:SHARE_ATTRIBUTION_HEADERS});
  }
  const response=NextResponse.redirect(target,303);
  for (const [name,value] of Object.entries(SHARE_ATTRIBUTION_HEADERS)) response.headers.set(name,value);
  const pending=request.cookies.get(SHARE_ATTRIBUTION_COOKIE)?.value;
  const hop=request.cookies.get(SHARE_ATTRIBUTION_HOP_COOKIE)?.value;
  // Single use, whatever happens next.
  if (hop!==undefined) response.cookies.set(SHARE_ATTRIBUTION_HOP_COOKIE,'',{...attributionHopCookieOptions,maxAge:0});
  if (!parseAttributionCookie(pending) || hop!==pending || !attributionActiveNavigation(request.headers)) return response;

  // The budget covers only the capture. Aborting getUser() could drop a
  // session Auth has already rotated, signing the person out; a missed follow
  // is the lesser loss. getUser() ends with the request itself.
  let budget: ReturnType<typeof abortSignals.scope> | undefined;
  let session: ReturnType<typeof sessionCookieBridge> | undefined;
  try {
    session=sessionCookieBridge(request);
    const db=createServerClient(process.env.NEXT_PUBLIC_SUPABASE_URL!,process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,{
      cookies:session.cookies,
      global:{fetch:(input,init)=>fetchWithSignals(fetch,input,init,request.signal)},
    });
    const {data:{user},error}=await db.auth.getUser();
    if (!error && user && isConfirmedAccount(user)) {
      budget=abortSignals.scope([request.signal],2000);
      const result=await captureAttribution(user.id,pending,budget.signal);
      if (result==='captured' || result==='already' || result==='ignored') {
        response.cookies.set(SHARE_ATTRIBUTION_COOKIE,'',{...attributionCookieOptions,maxAge:0});
      }
    }
  } catch {
    // Pending attribution remains available to the existing auth flow. A fixed
    // line only: the error may carry the target or the session.
    console.error('Share attribution landing failed.');
  } finally {
    budget?.dispose();
    // Always, so cookies a getUser() refresh set reach the redirect.
    try { session?.apply(response); } catch {
      // Cookie refresh failure cannot prevent navigation to the shared content.
    }
  }
  return response;
}
