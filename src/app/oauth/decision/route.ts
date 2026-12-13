import {authRedirectOrigin} from '@/lib/auth/redirect-origin';
import {createClient} from '@/lib/supabase/server';
import {approveAuthorization,checkAuthorizeRequest,denyAuthorization} from '@/lib/oauth/service';
import {APPROVE_PATH,clearedPendingCookie,readPending} from '@/lib/oauth/pending';
const NO_STORE={'Cache-Control':'no-store','Referrer-Policy':'no-referrer'};
const back=(location:string,clear=true)=>new Response(null,{status:303,headers:{...NO_STORE,Location:location,...(clear?{'Set-Cookie':clearedPendingCookie()}:{})}});
/** Step 2: the signed-in person approves or denies, from our own page only. */
export async function POST(request:Request){
  if(!authRedirectOrigin(request.headers.get('origin'))||request.headers.get('sec-fetch-site')==='cross-site')return new Response(null,{status:403,headers:NO_STORE});
  const pending=readPending(request.headers.get('cookie'));
  if(!pending)return back(new URL(`${APPROVE_PATH}?error=expired`,request.url).href);
  const db=await createClient();
  const {data:{user}}=await db.auth.getUser();
  if(!user)return back(new URL(APPROVE_PATH,request.url).href,false);
  // Only an account with an email address may approve (board: guests join first).
  if(user.is_anonymous!==false)return back(new URL(`${APPROVE_PATH}?error=guest`,request.url).href,false);
  const check=await checkAuthorizeRequest(pending);
  if(!check.ok)return back(check.redirect??new URL(`${APPROVE_PATH}?error=${check.error}`,request.url).href);
  const form=await request.formData().catch(()=>null);
  const decision=form?.get('decision');
  if(decision==='deny')return back(denyAuthorization(check.request));
  if(decision!=='approve')return new Response(null,{status:400,headers:NO_STORE});
  try{return back(await approveAuthorization(user.id,check.request));}
  catch{return back(new URL(`${APPROVE_PATH}?error=unavailable`,request.url).href,false);}
}
