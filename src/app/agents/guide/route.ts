import {canSeeOwnerGuide,ownerGuideHtml} from '@/lib/agents/guide';
function redirectReference(request:Request){
 return new Response(null,{status:308,headers:{Location:new URL('/api',request.url).href,'Cache-Control':'private, no-store'}});
}
function ownerGuideHeaders(){
 return {'Content-Type':'text/html; charset=utf-8','Cache-Control':'private, no-store','X-Robots-Tag':'noindex, nofollow','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"};
}
async function ownerGuide(request:Request){
 try{
  const {createClient}=await import('@/lib/supabase/server');
  const client=await createClient();
  const {data:{user},error}=await client.auth.getUser();
  if(error||!user)return redirectReference(request);
  const {data:profile,error:profileError}=await client.from('profiles').select('role').eq('id',user.id).maybeSingle();
  if(profileError||!canSeeOwnerGuide(user,profile))return redirectReference(request);
  return new Response(ownerGuideHtml(),{headers:ownerGuideHeaders()});
 }catch{return redirectReference(request);}
}
export function GET(request:Request){
 const cookie=request.headers.get('cookie')??'';
 const hasSession=/(?:^|;\s*)sb-[^=;\s]*-auth-token(?:\.\d+)?=/.test(cookie);
 if(!hasSession)return redirectReference(request);
 return ownerGuide(request);
}
