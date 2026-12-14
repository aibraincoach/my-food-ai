import {checkAuthorizeRequest} from '@/lib/oauth/service';
import {APPROVE_PATH,clearedPendingCookie,pendingCookie} from '@/lib/oauth/pending';
const NO_STORE={'Cache-Control':'no-store','Referrer-Policy':'no-referrer'};
/** Step 1: check the request. A bad client or redirect URI is shown on our own
 * page; any other error goes back to the client with state and iss. A good
 * request waits in a cookie while the person signs in and decides; so does one
 * whose client document can't be fetched just now, so the approve page can
 * offer Try again (reviewer cff11af0). */
export async function GET(request:Request){
  const url=new URL(request.url),approve=new URL(APPROVE_PATH,url).href;
  // An old waiting request must never be approved in place of a refused one.
  const refuse=(location:string)=>new Response(null,{status:303,headers:{...NO_STORE,Location:location,'Set-Cookie':clearedPendingCookie()}});
  // Too long to wait in a cookie: refused before the client document is fetched.
  const cookie=pendingCookie(url.searchParams.toString());
  if(!cookie)return refuse(approve);
  const check=await checkAuthorizeRequest(url.searchParams);
  if(!check.ok&&check.error!=='temporarily_unavailable')return refuse(check.redirect??approve);
  return new Response(null,{status:303,headers:{...NO_STORE,Location:approve,'Set-Cookie':cookie}});
}
