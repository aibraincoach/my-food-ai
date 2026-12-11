import 'server-only';
import {NextResponse,type NextRequest} from 'next/server';
import {attributionTargetPath,validAttributionToken,attributionHash,SHARE_ATTRIBUTION_COOKIE,SHARE_ATTRIBUTION_HEADERS,attributionCookieOptions} from './attribution';
/** A pending digest is deliberately not a validity signal. Known, unknown and
 * expired well-formed tags have the same transport; Auth capture revalidates. */
export async function attributionLanding(request:NextRequest):Promise<NextResponse|null>{
 if(request.method!=='GET'||!request.nextUrl.searchParams.has('s'))return null;
 const path=attributionTargetPath(request.nextUrl.pathname);if(!path)return null;
 const clean=request.nextUrl.clone();clean.searchParams.delete('s');
 const response=NextResponse.redirect(clean,307);for(const[name,value]of Object.entries(SHARE_ATTRIBUTION_HEADERS))response.headers.set(name,value);
 const values=request.nextUrl.searchParams.getAll('s');
 if(values.length===1&&validAttributionToken(values[0])){
  try{const hash=await attributionHash(values[0]),privateHash=path.startsWith('/s/')?'.'+await attributionHash(path.slice(3)):'';
  response.cookies.set(SHARE_ATTRIBUTION_COOKIE,hash+privateHash,attributionCookieOptions);
  }catch{/* Optional metadata cannot prevent the untagged content redirect. */}
 }
 return response;
}
