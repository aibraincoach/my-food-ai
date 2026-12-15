// No 'server-only' import: the Edge middleware loads this module, and that
// guard is for the Node server graph. It holds no secrets.
import {NextResponse,type NextRequest} from 'next/server';
import {attributionActiveNavigation, attributionDocumentNavigation} from './attribution-navigation';
import {
  attributionTargetPath, validAttributionToken, attributionHash, ATTRIBUTION_TARGET_MAX,
  SHARE_ATTRIBUTION_COOKIE, SHARE_ATTRIBUTION_HOP_COOKIE, attributionHopCookieOptions, SHARE_ATTRIBUTION_HEADERS, attributionCookieOptions,
} from './attribution';

/** A pending digest is deliberately not a validity signal. Known, unknown and
 * expired well-formed tags have the same transport; capture revalidates. */
export async function attributionLanding(request:NextRequest):Promise<NextResponse|null> {
  if (request.method!=='GET' || !request.nextUrl.searchParams.has('s')) return null;
  const path=attributionTargetPath(request.nextUrl.pathname);
  if (!path) return null;

  const clean=request.nextUrl.clone();
  clean.searchParams.delete('s');
  const values=request.nextUrl.searchParams.getAll('s');
  const eligible=values.length===1 && validAttributionToken(values[0]) && attributionDocumentNavigation(request.headers);
  let pending: string | undefined;
  if (eligible) {
    try {
      const hash=await attributionHash(values[0]);
      const privateHash=path.startsWith('/s/')?'.'+await attributionHash(path.slice(3)):'';
      pending=hash+privateHash;
    } catch {
      // The content address remains reachable if hashing fails.
    }
  }

  const sessionPresent=request.cookies.getAll().some(({name})=>/^sb-.+-auth-token(?:\.\d+)?$/.test(name));
  // A target too long for the hop goes straight to the content; the pending
  // cookie stays for the auth flow, so the link never dead-ends.
  const to=clean.pathname+clean.search;
  const capture=pending && sessionPresent && to.length<=ATTRIBUTION_TARGET_MAX && attributionActiveNavigation(request.headers);
  const target=capture ? new URL('/api/share-attribution/land',clean.origin) : clean;
  if (capture) target.searchParams.set('to',to);
  const response=NextResponse.redirect(target,307);
  for (const [name,value] of Object.entries(SHARE_ATTRIBUTION_HEADERS)) response.headers.set(name,value);
  if (pending) response.cookies.set(SHARE_ATTRIBUTION_COOKIE,pending,attributionCookieOptions);
  if (capture && pending) response.cookies.set(SHARE_ATTRIBUTION_HOP_COOKIE,pending,attributionHopCookieOptions);
  return response;
}
