import 'server-only';
import {createServerClient} from '@supabase/ssr';
import {sessionCookieBridge} from '@/lib/auth/session-cookies';
import {abortSignals} from '@/lib/cancellation';
import {fetchWithSignals} from '@/lib/supabase/cancellable-fetch';
import {captureAttribution} from './attribution-server';
import {NextResponse,type NextRequest} from 'next/server';
import {attributionTargetPath,validAttributionToken,attributionHash,SHARE_ATTRIBUTION_COOKIE,SHARE_ATTRIBUTION_HEADERS,attributionCookieOptions} from './attribution';
/** A pending digest is deliberately not a validity signal. Known, unknown and
 * expired well-formed tags have the same transport; capture revalidates. */
export async function attributionLanding(request:NextRequest):Promise<NextResponse|null>{
 if(request.method!=='GET'||!request.nextUrl.searchParams.has('s'))return null;
 const path=attributionTargetPath(request.nextUrl.pathname);if(!path)return null;
 const clean=request.nextUrl.clone();clean.searchParams.delete('s');
 const response=NextResponse.redirect(clean,307);for(const[name,value]of Object.entries(SHARE_ATTRIBUTION_HEADERS))response.headers.set(name,value);
 const values=request.nextUrl.searchParams.getAll('s');
 if(values.length!==1||!validAttributionToken(values[0]))return response;

 // Opening a link can grant a follow. Embedded loads and prefetches cannot.
 const mode=request.headers.get('sec-fetch-mode');
 const destination=request.headers.get('sec-fetch-dest');
 if((mode&&mode!=='navigate')||(destination&&destination!=='document')||
   request.headers.has('next-router-prefetch')||
   /prefetch/i.test(request.headers.get('sec-purpose')??request.headers.get('purpose')??''))return response;
 const budget=abortSignals.scope([request.signal],2000);
 try{
  const hash=await attributionHash(values[0]);
  const privateHash=path.startsWith('/s/')?'.'+await attributionHash(path.slice(3)):'';
  const pending=hash+privateHash;
  response.cookies.set(SHARE_ATTRIBUTION_COOKIE,pending,attributionCookieOptions);

  if(!request.cookies.getAll().length)return response;

  const session=sessionCookieBridge(request);
  const db=createServerClient(process.env.NEXT_PUBLIC_SUPABASE_URL!,process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,{
   cookies:session.cookies,
   global:{fetch:(input,init)=>fetchWithSignals(fetch,input,init,budget.signal)},
  });
  const {data:{user},error}=await db.auth.getUser();
  session.apply(response);
  if(!error&&user&&!user.is_anonymous){
   const result=await captureAttribution(user.id,pending,budget.signal);
   if(result!=='pending')response.cookies.set(SHARE_ATTRIBUTION_COOKIE,'',{...attributionCookieOptions,maxAge:0});
  }
 }catch{/* Keep pending attribution if optional capture is unavailable. */}
 finally{budget.dispose();}
 return response;
}
