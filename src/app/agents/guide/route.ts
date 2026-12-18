import {APP_NAME,SITE_URL} from '@/lib/brand';
const escape=(value:string)=>value.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
function redirectReference(request:Request){
 return new Response(null,{status:308,headers:{Location:new URL('/api',request.url).href,'Cache-Control':'public, max-age=300'}});
}
const OWNER_WARNING="This connection reads every account's data: all people, meals, photos, reports, errors and the audit log. Make one only for an agent you run and trust.";
function ownerGuideResponse(){
 const address=escape(SITE_URL+'/mcp/owner/k/<key>');
 const html=`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escape(APP_NAME)} agent guide</title><style>body{margin:0;background:#EFEDE8;color:#1A1917;font:15px/1.6 system-ui,sans-serif}main{max-width:760px;margin:auto;padding:32px 20px}h1{font-size:26px}h2{font-size:20px;margin-top:32px}code{font-family:monospace;overflow-wrap:anywhere}a{color:inherit;display:inline-block;min-height:44px;line-height:44px}section{margin-top:24px;padding-top:16px;border-top:1px solid #d9d5cc}li{margin:6px 0}</style></head><body><main><h1>${escape(APP_NAME)} agent guide</h1><p>This is the public agent reference for a person's own meals. <a href="/api">Open the full reference</a>.</p><section id="owner-agent-connection"><h2>Owner agent connection</h2><p>Only the site owner sees this section. A connection made here reads the whole app, read-only, and every call is recorded in the audit log.</p><p><strong>Address:</strong> <code>${address}</code></p><p>The address carries its key and is shown only once when you create the connection.</p><ol><li>Open <a href="/admin/access">Admin → Admin access → Agent connections</a>.</li><li>Press Connect an agent, enter a name, and press Create connection.</li><li>Paste the address as the server address. No other key is needed.</li></ol><p>${escape(OWNER_WARNING)}</p><p>It can read: every account's people, meals, photos, reports, errors and the audit log. It cannot change anything. The limit is 60 calls a minute per connection.</p></section></main></body></html>`;
 return new Response(html,{headers:{'Content-Type':'text/html; charset=utf-8','Cache-Control':'private, no-store','X-Robots-Tag':'noindex, nofollow','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"}});
}
async function ownerGuide(request:Request){
 try{
  const {createClient}=await import('@/lib/supabase/server');
  const client=await createClient();
  const {data:{user},error}=await client.auth.getUser();
  if(error||!user)return redirectReference(request);
  const {data:profile,error:profileError}=await client.from('profiles').select('role').eq('id',user.id).maybeSingle();
  if(profileError||profile?.role!=='owner')return redirectReference(request);
  return ownerGuideResponse();
 }catch{return redirectReference(request);}
}
export function GET(request:Request){
 const cookie=request.headers.get('cookie')??'';
 const hasSession=/(?:^|;\s*)sb-[^=;\s]*-auth-token(?:\.\d+)?=/.test(cookie);
 if(!hasSession)return redirectReference(request);
 return ownerGuide(request);
}
