import {checkAuthorizeRequest} from '@/lib/oauth/service';
import {APPROVE_PATH,pendingCookie} from '@/lib/oauth/pending';
const NO_STORE={'Cache-Control':'no-store','Referrer-Policy':'no-referrer'};
/** Step 1: check the request. A bad client or redirect URI is shown on our own
 * page; any other error goes back to the client with state and iss. A good
 * request waits in a cookie while the person signs in and decides. */
export async function GET(request:Request){
  const url=new URL(request.url);
  if(url.search.length>4096)return Response.redirect(new URL(`${APPROVE_PATH}?error=invalid_request`,url),303);
  const check=await checkAuthorizeRequest(url.searchParams);
  if(!check.ok)return new Response(null,{status:303,headers:{...NO_STORE,Location:check.redirect??new URL(`${APPROVE_PATH}?error=${check.error}`,url).href}});
  return new Response(null,{status:303,headers:{...NO_STORE,Location:new URL(APPROVE_PATH,url).href,'Set-Cookie':pendingCookie(url.searchParams.toString())}});
}
