import{abortSignals}from'../src/lib/cancellation.ts';
import assert from 'node:assert/strict';import test from 'node:test';import{NextRequest}from'next/server.js';
test('actual people middleware returns404 before streaming for missing handles, including RSC and lists; outage stays503',async()=>{
 const {middleware}=await import('../src/middleware.ts'),prior={fetch:globalThis.fetch,url:process.env.NEXT_PUBLIC_SUPABASE_URL,key:process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,scope:abortSignals.scope,app:process.env.APP_URL,disposable:process.env.MFA_TEST_DISPOSABLE,vercel:process.env.VERCEL,vercelEnv:process.env.VERCEL_ENV};
 process.env.APP_URL='http://127.0.0.1:9';process.env.MFA_TEST_DISPOSABLE='1';delete process.env.VERCEL;delete process.env.VERCEL_ENV;
 process.env.NEXT_PUBLIC_SUPABASE_URL='https://fixture.invalid';process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY='fixture';
 const id='00000000-0000-4000-8000-000000000001',enc=x=>Buffer.from(JSON.stringify(x)).toString('base64url'),exp=Math.floor(Date.now()/1000)+3600,user={id,aud:'authenticated',role:'authenticated',app_metadata:{},user_metadata:{},created_at:'2026-01-01T00:00:00Z'},session={access_token:enc({alg:'HS256',typ:'JWT'})+'.'+enc({sub:id,exp})+'.fixture',refresh_token:'fixture',expires_at:exp,expires_in:3600,token_type:'bearer',user};
 let rows=[],outage=false,previous=null,aliasOutage=false,aliasReads=0,reads=0,lookupSignal,spentBudget=null,screenReads=0,budgetDisposed=null;
 globalThis.fetch=async(input,init)=>{
  const url=new URL(input instanceof Request?input.url:String(input));
  if(url.pathname.startsWith('/status/')){screenReads++;assert.equal(init.signal,lookupSignal,'lookup and renderer share one deadline');await Promise.resolve();if(budgetDisposed)assert.equal(budgetDisposed.value,false,'budget remains live through awaited HTML render');return new Response('<html lang="en"><body>Existing screen</body></html>',{headers:{'content-type':'text/html'}});}
  if(url.pathname==='/auth/v1/user')return Response.json(user);
  if(url.pathname==='/rest/v1/profiles')return Response.json({id,role:'user'});
  if(['/rest/v1/rpc/social_person','/rest/v1/rpc/read_public_profile_person'].includes(url.pathname)){lookupSignal=init.signal;if(spentBudget)spentBudget.abort(Error('deadline spent by lookup'));reads++;assert.equal(JSON.parse(init.body).p_handle,'old handle');return outage?Response.json({code:'XX000',message:'PRIVATE'},{status:500}):Response.json(rows);}
  if(url.pathname==='/rest/v1/rpc/resolve_previous_handle'){aliasReads++;assert.equal(init.signal,lookupSignal);assert.equal(JSON.parse(init.body).p_handle,'old handle');return aliasOutage?Response.json({code:'XX000',message:'PRIVATE'},{status:500}):Response.json(previous);}
  throw Error('unexpected '+url.pathname);
 };
 const request=(path,rsc=false,auth=true)=>{const r=new NextRequest('https://app.invalid'+path);if(auth)r.cookies.set('sb-fixture-auth-token','base64-'+enc(session));if(rsc)r.headers.set('RSC','1');return r;};
 try{
  const signedout=await middleware(request('/people/old%20handle',false,false));assert.equal(signedout.status,404);assert.equal(signedout.headers.get('cache-control'),'private, no-store');assert.equal(reads,1);
  const signedoutList=await middleware(request('/people/old%20handle/followers',false,false));assert.equal(signedoutList.status,307);assert.equal(new URL(signedoutList.headers.get('location')).pathname,'/welcome');assert.equal(reads,1);
  previous='new handle';
  for(const [tail,auth] of [['',false],['',true],['/followers',true],['/following',true]]){
   const input=request('/people/old%20handle'+tail+'?from=share',false,auth);input.headers.set('host','noexcusesfoodapp.tech');
   const res=await middleware(input);
   assert.equal(res.status,307);assert.equal(res.headers.get('location'),'/people/new%20handle'+tail+'?from=share');assert.equal(res.headers.get('cache-control'),'private, no-store');
  }
  previous=null;aliasOutage=true;const aliasFailed=await middleware(request('/people/old%20handle',false,false));assert.equal(aliasFailed.status,503);aliasOutage=false;
  const aliasesBeforeCurrent=aliasReads;
  rows=[{handle:'old handle'}];const signedoutFound=await middleware(request('/people/old%20handle',false,false));assert.equal(signedoutFound.status,200);assert.equal(signedoutFound.headers.get('cache-control'),'private, no-store');assert.equal(aliasReads,aliasesBeforeCurrent,'current handles must not query history');assert.equal(signedoutFound.cookies.getAll().some(c=>c.name==='sb-fixture-auth-token'),false);
  outage=true;const signedoutOutage=await middleware(request('/people/old%20handle',false,false));assert.equal(signedoutOutage.status,503);assert.equal(signedoutOutage.headers.get('cache-control'),'private, no-store');rows=[];outage=false;

  for(const path of ['/people/old%20handle','/people/old%20handle/followers'])for(const rsc of [false,true]){const r=await middleware(request(path,rsc));assert.equal(r.status,404);assert.equal(r.headers.get('location'),null);assert.equal(r.headers.get('cache-control'),'private, no-store');assert.equal(r.headers.get('x-middleware-next'),null);assert.ok(r.cookies.getAll().length);assert.equal(new URL(r.headers.get('x-middleware-rewrite')).pathname,'/status/not-found');}

  rows=[{handle:'old handle'}];const found=await middleware(request('/people/old%20handle'));assert.equal(found.status,200);assert.equal(found.headers.get('x-middleware-next'),'1');
  outage=true;const unavailable=await middleware(request('/people/old%20handle'));assert.equal(unavailable.status,503);assert.equal(new URL(unavailable.headers.get('x-middleware-rewrite')).pathname,'/status/error');assert.equal(unavailable.headers.get('cache-control'),'private, no-store');assert.ok(unavailable.cookies.getAll().length);assert.doesNotMatch(await unavailable.text(),/PRIVATE/);
  budgetDisposed={value:false};abortSignals.scope=(signals,milliseconds)=>{const scope=prior.scope(signals,milliseconds);return{...scope,dispose:()=>{budgetDisposed.value=true;scope.dispose();}};};
  outage=false;rows=[];const rendered=await middleware(request('/people/old%20handle',true));assert.equal(rendered.status,404);assert.equal(budgetDisposed.value,true);budgetDisposed=null;
  rows=[];outage=false;screenReads=0;let scopes=0,disposed=0;
  abortSignals.scope=(signals,milliseconds)=>{assert.equal(milliseconds,8000);assert.deepEqual(signals,[]);scopes++;spentBudget=new AbortController();return{signal:spentBudget.signal,abort:reason=>spentBudget.abort(reason),dispose:()=>{disposed++;}};};
  const spent=await middleware(request('/people/old%20handle',true));assert.equal(spent.status,503);assert.equal(new URL(spent.headers.get('x-middleware-rewrite')).pathname,'/status/error');assert.equal(screenReads,0,'local status rendering never allocates a network request');assert.equal(scopes,1);assert.equal(disposed,1);assert.ok(spent.cookies.getAll().length);
 }finally{abortSignals.scope=prior.scope;globalThis.fetch=prior.fetch;for(const[k,v]of[['NEXT_PUBLIC_SUPABASE_URL',prior.url],['NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY',prior.key],['APP_URL',prior.app],['MFA_TEST_DISPOSABLE',prior.disposable],['VERCEL',prior.vercel],['VERCEL_ENV',prior.vercelEnv]])if(v===undefined)delete process.env[k];else process.env[k]=v;}
});
