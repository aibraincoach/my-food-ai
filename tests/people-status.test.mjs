import assert from 'node:assert/strict';import test from 'node:test';import{NextRequest}from'next/server.js';
test('actual people middleware returns404 before streaming for missing handles, including RSC and lists; outage stays503',async()=>{
 const {middleware}=await import('../src/middleware.ts'),prior={fetch:globalThis.fetch,url:process.env.NEXT_PUBLIC_SUPABASE_URL,key:process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY};
 process.env.NEXT_PUBLIC_SUPABASE_URL='https://fixture.invalid';process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY='fixture';
 const id='00000000-0000-4000-8000-000000000001',enc=x=>Buffer.from(JSON.stringify(x)).toString('base64url'),exp=Math.floor(Date.now()/1000)+3600,user={id,aud:'authenticated',role:'authenticated',app_metadata:{},user_metadata:{},created_at:'2026-01-01T00:00:00Z'},session={access_token:enc({alg:'HS256',typ:'JWT'})+'.'+enc({sub:id,exp})+'.fixture',refresh_token:'fixture',expires_at:exp,expires_in:3600,token_type:'bearer',user};
 let rows=[],outage=false,reads=0;
 globalThis.fetch=async(input,init)=>{
  const url=new URL(input instanceof Request?input.url:String(input));
  if(url.pathname.startsWith('/status/'))return new Response('<html lang="en"><body>Existing screen</body></html>',{headers:{'content-type':'text/html'}});
  if(url.pathname==='/auth/v1/user')return Response.json(user);
  if(url.pathname==='/rest/v1/profiles')return Response.json({id,role:'user'});
  if(url.pathname==='/rest/v1/rpc/social_person'){reads++;assert.equal(JSON.parse(init.body).p_handle,'old handle');return outage?Response.json({code:'XX000',message:'PRIVATE'},{status:500}):Response.json(rows);}
  throw Error('unexpected '+url.pathname);
 };
 const request=(path,rsc=false,auth=true)=>{const r=new NextRequest('https://app.invalid'+path);if(auth)r.cookies.set('sb-fixture-auth-token','base64-'+enc(session));if(rsc)r.headers.set('RSC','1');return r;};
 try{
  const signedout=await middleware(request('/people/old%20handle',false,false));assert.equal(signedout.status,307);assert.equal(reads,0);
  for(const path of ['/people/old%20handle','/people/old%20handle/followers'])for(const rsc of [false,true]){const r=await middleware(request(path,rsc));assert.equal(r.status,404);assert.equal(r.headers.get('location'),null);assert.equal(r.headers.get('cache-control'),'private, no-store');assert.equal(r.headers.get('x-middleware-next'),null);assert.ok(r.cookies.getAll().length);assert.equal(r.headers.get('x-middleware-rewrite'),null);assert.match(await r.text(),/<html/);}
  rows=[{handle:'old handle'}];const found=await middleware(request('/people/old%20handle'));assert.equal(found.status,200);assert.equal(found.headers.get('x-middleware-next'),'1');
  outage=true;const unavailable=await middleware(request('/people/old%20handle'));assert.equal(unavailable.status,503);assert.equal(unavailable.headers.get('x-middleware-rewrite'),null);assert.equal(unavailable.headers.get('cache-control'),'private, no-store');assert.ok(unavailable.cookies.getAll().length);assert.doesNotMatch(await unavailable.text(),/PRIVATE/);
 }finally{globalThis.fetch=prior.fetch;for(const[k,v]of[['NEXT_PUBLIC_SUPABASE_URL',prior.url],['NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY',prior.key]])if(v===undefined)delete process.env[k];else process.env[k]=v;}
});
