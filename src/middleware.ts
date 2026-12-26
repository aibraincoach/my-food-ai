import {personStatusResponse} from '@/lib/auth/person-status';
import {sharedReturnTo,withSharedReturn} from '@/lib/auth/shared-return';
import {createAdminClient} from '@/lib/supabase/admin';
import {auditAdminPage,ADMIN_OPEN_HEADER} from '@/lib/admin/page-audit';
import {abortSignals} from '@/lib/cancellation';
import {readLinkMeal} from '@/lib/sharing/link-read';
import {LINK_HEADERS,linkFailure,shareSecretHash} from '@/lib/sharing/capability';
import {isLocale} from '@/i18n/locales';
import { verifiedUserCookie } from "@/lib/auth/verified-cookie";
import { VERIFIED_USER_HEADER } from "@/lib/auth/verified-user-header";
import { mediaSessionEpoch } from "@/lib/auth/media-session-epoch";
import { NextResponse, type NextRequest } from "next/server";
import { createServerClient } from "@supabase/ssr";
import { adminRequestAllowed, adminNotFoundResponse } from "@/lib/auth/admin-access";
import { postRequestAllowed } from "@/lib/auth/post-access";
import { sessionCookieBridge } from "@/lib/auth/session-cookies";

const PROTECTED = ["/first-meal", "/", "/search", "/days", "/profile", "/posts", "/social", "/notifications", "/people"];

export async function middleware(request: NextRequest) {
  request.headers.delete(ADMIN_OPEN_HEADER);
  if(request.method==='GET'&&request.nextUrl.searchParams.has('s')){
    const {attributionLanding}=await import('@/lib/sharing/attribution-landing');
    const landing=await attributionLanding(request);if(landing)return landing;
  }
  request.headers.delete(VERIFIED_USER_HEADER);
  request.headers.delete('x-mfa-shell-locale');
  request.headers.delete('x-mfa-link-checked');
  if(request.nextUrl.pathname==='/profile/about'){const target=request.nextUrl.clone();target.pathname='/how-it-works';return NextResponse.redirect(target,308);}
  if(request.nextUrl.pathname==='/api'){
    const {wantsPlainReference}=await import('@/lib/agents/reference');
    const forwarded=new Headers(request.headers);forwarded.set('x-mfa-app-path','/api');
    if(wantsPlainReference(request.headers.get('accept'))){const target=request.nextUrl.clone();target.pathname='/api.txt';target.search='';const response=NextResponse.rewrite(target,{request:{headers:forwarded}});response.headers.set('Vary','Accept');return response;}
    const response=NextResponse.next({request:{headers:forwarded}});response.headers.set('Vary','Accept');return response;
  }
  const capability=request.nextUrl.pathname.match(/^\/s\/([^/]+)\/?$/);
  if(capability){
    const secret=capability[1],read=await readLinkMeal(request,secret);
    if(read.status!==200)return linkFailure(read.status);
    const forwarded=new Headers(request.headers);forwarded.set('x-mfa-link-checked',await shareSecretHash(secret));forwarded.set('x-mfa-app-path','/');
    const response=NextResponse.next({request:{headers:forwarded}});for(const[name,value]of Object.entries(LINK_HEADERS))response.headers.set(name,value);return response;
  }
  // On matched app pages, overwrite any caller-supplied canonical path.
  request.headers.set('x-mfa-app-path', request.nextUrl.pathname);
  // Public documents accept a validated, non-credential locale
  // override. Return before constructing Auth or reading account data.
  if (['/shell', '/welcome', '/how-it-works', '/sign-in', '/sign-up', '/reset-password', '/new-password', '/privacy', '/terms', '/about', '/contact', '/notices', '/status/not-found', '/status/error'].includes(request.nextUrl.pathname)) {
    const locale = request.nextUrl.searchParams.get('lang');
    const headers = new Headers(request.headers);
    if (isLocale(locale)) headers.set('x-mfa-shell-locale', locale);
    const status=request.nextUrl.pathname==='/status/error'?503:request.nextUrl.pathname==='/status/not-found'?404:200;
    const response=NextResponse.next({status,request:{headers}});
    if(isLocale(locale))response.cookies.set('lang',locale,{path:'/',sameSite:'lax',secure:request.nextUrl.protocol==='https:'});
    response.headers.set('Cache-Control','private, no-store');
    // The answer to a sent form (entry-answer.ts) holds an email: it is good for one page view, also when that view was broken off.
    // Not on a POST: that reply may carry the next answer.
    // Written as a plain header: a cookie set through response.cookies would already be gone when this page reads it.
    if(request.method==='GET'&&request.cookies.has('mfa-entry-answer'))response.headers.append('Set-Cookie','mfa-entry-answer=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax'+(process.env.NODE_ENV==='production'?'; Secure':''));
    return response;
  }
  const publicLocale=request.nextUrl.pathname==='/'?request.nextUrl.searchParams.get('lang'):null;
  if(isLocale(publicLocale))request.headers.set('x-mfa-shell-locale',publicLocale);
  const session = sessionCookieBridge(request);
  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    {
      cookies: session.cookies,
    }
  );
  const { data: claimsData } = await supabase.auth.getClaims();
  const userId = typeof claimsData?.claims?.sub === "string" ? claimsData.claims.sub : null;
  if (userId) {
    request.headers.set(VERIFIED_USER_HEADER, userId);
    session.refreshRequestHeaders();
  }
  session.cookies.setAll([verifiedUserCookie(userId, request.nextUrl.protocol === "https:")]);
  const pathname = request.nextUrl.pathname;
  // The OAuth return is a document load; RSC navigation/prefetch already passed
  // onboarding. Admin still checks its role on every request.
  let profile: {id: string; role: string} | null = null;
  if (userId && (!request.headers.get("RSC") || pathname === "/admin" || pathname.startsWith("/admin/"))) {
    try {
      const {data, error} = await supabase.from("profiles").select("id,role").eq("id", userId)
        .abortSignal(abortSignals.timeout(8000)).maybeSingle();
      if (error) throw error;
      profile = data;
    } catch {
      if(pathname==='/admin'||pathname.startsWith('/admin/'))return adminNotFoundResponse(session.response);
      return session.apply(new NextResponse("Your account could not be loaded. Try again.", {
        status: 503, headers: {"Cache-Control": "private, no-store", "Content-Type": "text/plain; charset=utf-8"},
      }));
    }
    if(!profile&&(pathname==="/admin"||pathname.startsWith("/admin/")))return adminNotFoundResponse(session.response);
    if (!profile && pathname !== "/choose-handle") {
      return session.apply(NextResponse.redirect(new URL(withSharedReturn("/choose-handle",request.nextUrl.searchParams.get("returnTo")??pathname), request.url)));
    }
    if (profile && pathname === "/choose-handle") {
      return session.apply(NextResponse.redirect(new URL(sharedReturnTo(request.nextUrl.searchParams.get("returnTo"))??"/", request.url)));
    }
  }
  if (!userId && pathname === "/choose-handle") {
    return session.apply(NextResponse.redirect(new URL(withSharedReturn("/welcome",request.nextUrl.searchParams.get("returnTo")), request.url)));
  }
  if (pathname === "/admin" || pathname.startsWith("/admin/")) {
    const allowed = await adminRequestAllowed(
      userId ?? undefined,
      async () => ({data: profile, error: null}),
    );
    if(!allowed)return adminNotFoundResponse(session.response);
    const scope=abortSignals.scope([request.signal],8000);
    try{
      const personLook=/^\/admin\/people\/[^/]+(?:\/feed)?\/?$/.test(pathname);
      if(personLook&&request.headers.get('Next-Router-Prefetch'))return adminNotFoundResponse(session.response);
      const openNonce=crypto.randomUUID();
      if(!await auditAdminPage(userId!,pathname,args=>Promise.resolve(createAdminClient(scope.signal).rpc('admin_record_open',args)),openNonce))return adminNotFoundResponse(session.response);
      // Bind only the freshly audited request; never forward a caller's nonce.
      request.headers.set(ADMIN_OPEN_HEADER,openNonce);
      session.refreshRequestHeaders();
    }finally{scope.abort();scope.dispose();}
    session.response.headers.set('Cache-Control','private, no-store');
    session.response.headers.set('X-Robots-Tag','noindex, nofollow');
    session.response.headers.set('Content-Security-Policy',"frame-ancestors 'none'; object-src 'none'; base-uri 'self'; form-action 'self'");
  }
  // Public shared-meal documents need a real 404 before the streaming layout.
  // Do not expose any other social route or owner editing route anonymously.
  if (!userId && pathname.startsWith('/social/')) {
    const id=pathname.match(/^\/social\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/?$/i)?.[1]?.toLowerCase();
    if(!id)return adminNotFoundResponse(session.response);
    try{
      const {data,error}=await supabase.rpc('read_public_meals',{p_ids:[id]}).abortSignal(abortSignals.timeout(8000));
      if(error)throw error;
      if(!Array.isArray(data))throw new Error('Invalid public meal response');
      if(data.length===0)return adminNotFoundResponse(session.response);
      if(data.length!==1||data[0].id!==id||data[0].visibility!=='everyone')throw new Error('Invalid public meal response');
      session.response.headers.set('Cache-Control','private, no-store');
      return session.response;
    }catch{
      return session.apply(new NextResponse('The meal could not be loaded. Try again.',{status:503,headers:{'Cache-Control':'private, no-store'}}));
    }
  }
  if(!userId&&pathname==='/'){
    const target=request.nextUrl.clone();target.pathname='/welcome';
    const response=NextResponse.rewrite(target,{request:{headers:request.headers}});
    response.headers.set('Cache-Control','private, no-store');
    if(isLocale(publicLocale))response.cookies.set('lang',publicLocale,{path:'/',sameSite:'lax',secure:request.nextUrl.protocol==='https:'});
    return session.apply(response);
  }
  // Before anonymous admission is released, the existing first-meal CTA joins
  // through signup. Keep verified signed-in users on the capture route.
  if(!userId&&pathname==='/first-meal'){
    return session.apply(NextResponse.redirect(new URL(withSharedReturn('/sign-up',pathname),request.url)));
  }
  const personPath=pathname.match(/^\/people\/([^/]+)(?:\/([^/]+))?\/?$/);
  const publicPersonPath=Boolean(personPath&&!personPath[2]);
  if (!userId && !publicPersonPath && PROTECTED.some((p) => pathname === p || pathname.startsWith(p + "/"))) {
    const welcome=new URL(withSharedReturn("/welcome",pathname),request.url);
    if(isLocale(publicLocale))welcome.searchParams.set('lang',publicLocale);
    return session.apply(NextResponse.redirect(welcome));
  }
  // Resolve status before root/tabs rendering; the status route directly renders
  // the existing screen without throwing beneath a streaming boundary.
  // Resolve people before the layout can stream a successful HTTP status.
  // Resolve a reserved alias here: the page cannot receive a missing handle.
  if(personPath&&(userId||publicPersonPath)){
    // The lookup has one bounded deadline; local screen rendering needs no fetch.
    const personBudget=abortSignals.scope([],8000);
    const personFailure=(status:404|503)=>personStatusResponse(request,status,session.apply);
    try{
      let handle:string;
      try{handle=decodeURIComponent(personPath[1]);}catch{return await personFailure(404);}
      try{
        const joined=Boolean(userId&&claimsData?.claims?.is_anonymous!==true);
        const {data,error}=await supabase.rpc(joined?'social_person':'read_public_profile_person',{p_handle:handle}).abortSignal(personBudget.signal);
        if(error||!Array.isArray(data)||data.length>1||data.some(person=>!person||typeof person.handle!=='string'))throw Error('Invalid person response');
        if(data.length===0){
          const list=personPath[2];
          if(list&&list!=='followers'&&list!=='following')return await personFailure(404);
          personBudget.signal.throwIfAborted();
          const previous=await supabase.rpc('resolve_previous_handle',{p_handle:handle}).abortSignal(personBudget.signal);
          if(previous.error)throw Error('Previous handle could not be read');
          if(typeof previous.data!=='string'||!previous.data)return await personFailure(404);
          const path='/people/'+encodeURIComponent(previous.data)+(list?'/'+list:'')+request.nextUrl.search;
          const response=NextResponse.redirect(new URL(path,request.url),307);
          response.headers.set('Cache-Control','private, no-store');
          return session.apply(response);
        }
        session.response.headers.set('Cache-Control','private, no-store');
      }catch{
        return await personFailure(503);
      }
    }finally{personBudget.dispose();}
  }
  const postPath = pathname.match(/^\/posts\/([^/]+)\/?$/);
  if (userId && postPath && !request.headers.get("RSC")) {
    const allowed = await postRequestAllowed(userId, postPath[1], () => supabase.from("posts")
      .select("id,user_id").eq("id", postPath[1]).eq("user_id", userId).is("deleted_at", null).maybeSingle());
    if (!allowed) return adminNotFoundResponse(session.response);
  }
  if (userId) {
    try {
      const {data: {session: authenticated}} = await supabase.auth.getSession();
      const identity = mediaSessionEpoch(authenticated);
      if (identity?.userId === userId) {
        session.response.headers.set("x-mfa-media-user", identity.userId);
        session.response.headers.set("x-mfa-media-session", identity.epoch);
      }
    } catch { /* Unknown identity leaves private caching disabled. */ }
  }
  if (pathname === "/" && userId) {
    session.response.headers.set("Cache-Control", "private, no-store");
  }
  return session.response;
}

export const config = {
  matcher: ["/api", "/privacy", "/terms", "/about", "/contact", "/notices", "/s/:secret", "/first-meal", "/shell", "/welcome", "/how-it-works", "/sign-in", "/sign-up", "/reset-password", "/new-password", "/", "/search/:path*", "/discover", "/days/:path*", "/profile/:path*", "/posts/:path*", "/social/:path*", "/notifications/:path*", "/people/:path*", "/status/:path*", "/admin/:path*", "/choose-handle"],

};
