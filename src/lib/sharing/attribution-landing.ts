import 'server-only';
import {NextResponse,type NextRequest} from 'next/server';
import {abortSignals} from '@/lib/cancellation';
import {createAdminClient} from '@/lib/supabase/admin';
import {attributionTargetPath,validAttributionToken,attributionHash,SHARE_ATTRIBUTION_COOKIE,SHARE_ATTRIBUTION_HEADERS,attributionCookieOptions} from './attribution';
/** Strip the tag before rendering content/auth. No response exposes the lookup
 * result or identity, and lookup failures never block the original content. */
export async function attributionLanding(request:NextRequest):Promise<NextResponse|null>{
 if(request.method!=='GET'||!request.nextUrl.searchParams.has('s'))return null;
 const path=attributionTargetPath(request.nextUrl.pathname);if(!path)return null;
 const clean=request.nextUrl.clone();clean.searchParams.delete('s');
 const response=NextResponse.redirect(clean,307);for(const[name,value]of Object.entries(SHARE_ATTRIBUTION_HEADERS))response.headers.set(name,value);
 const values=request.nextUrl.searchParams.getAll('s'),token=values.length===1&&validAttributionToken(values[0])?values[0]:'0000000000000000000000';
 const budget=abortSignals.scope([],2000);
 try{const hash=await attributionHash(token),secret=path.startsWith('/s/')?await attributionHash(path.slice(3)):null;
  const {data,error}=await createAdminClient(budget.signal).rpc('valid_share_attribution_landing',{p_hash:hash,p_path:path,p_private_hash:secret}).abortSignal(budget.signal);
  if(!error&&data===true&&values.length===1&&validAttributionToken(values[0]))response.cookies.set(SHARE_ATTRIBUTION_COOKIE,hash,attributionCookieOptions);
 }catch{/* Attribution failure never changes content availability or emits keys. */}
 finally{budget.dispose();}
 return response;
}
