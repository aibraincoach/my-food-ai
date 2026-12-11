import test,{beforeEach,afterEach} from'node:test';import assert from'node:assert/strict';import{NextRequest}from'next/server.js';
import{personStatusResponse as respond,personStatusOrigin}from'../src/lib/auth/person-status.ts';
const deployment='https://unit-deployment.vercel.app',envKeys=['VERCEL','VERCEL_ENV','VERCEL_URL','APP_URL','NODE_ENV','MFA_TEST_DISPOSABLE','NEXT_PUBLIC_SITE_URL'];let priorEnv;
beforeEach(()=>{priorEnv=Object.fromEntries(envKeys.map(key=>[key,process.env[key]]));Object.assign(process.env,{VERCEL:'1',VERCEL_ENV:'preview',VERCEL_URL:'unit-deployment.vercel.app',NEXT_PUBLIC_SITE_URL:'https://noexcusesfoodapp.tech'});});
afterEach(()=>{for(const[key,value]of Object.entries(priorEnv))if(value===undefined)delete process.env[key];else process.env[key]=value;});
const personStatusResponse=(request,status,apply)=>respond(request,status,apply,new AbortController().signal);
const request=()=>{const r=new NextRequest('https://attacker.invalid/people/missing');r.cookies.set('lang','ja');r.cookies.set('sb-auth-token','PRIVATE');r.headers.set('authorization','Bearer PRIVATE');r.headers.set('RSC','1');return r;};
const apply=r=>{r.cookies.set('refreshed','original-session',{httpOnly:true});return r;};
test('final HTML status uses only trusted origin/fixed path/locale and never upstream cookies or caller credentials',async()=>{
 const prior=globalThis.fetch;let calls=0;
 globalThis.fetch=async(url,init)=>{
  calls++;assert.equal(url.origin,deployment);assert.equal(url.pathname,'/status/not-found');assert.equal(url.search,'?lang=ja');assert.deepEqual(init.headers,{accept:'text/html'});assert.equal(init.credentials,'omit');assert.equal(init.redirect,'error');assert.equal(init.cache,'no-store');assert.ok(init.signal);
  return new Response('<html lang="ja"><body>Existing UI</body></html>',{headers:{'content-type':'text/html','set-cookie':'foreign=PRIVATE','location':'https://attacker.invalid'}});
 };
 try{const r=await personStatusResponse(request(),404,apply);assert.equal(r.status,404);assert.match(await r.text(),/Existing UI/);assert.equal(r.headers.get('cache-control'),'private, no-store');assert.equal(r.headers.get('location'),null);assert.equal(r.cookies.get('refreshed').value,'original-session');assert.equal(r.cookies.get('foreign'),undefined);assert.equal(calls,1);}finally{globalThis.fetch=prior;}
});
test('renderer failure uses at most one generic error render and never leaks the upstream failure body',async()=>{
 const prior=globalThis.fetch;let calls=0;
 globalThis.fetch=async(url)=>{calls++;if(calls===1)return new Response('PRIVATE FAILURE',{status:500});assert.equal(url.pathname,'/status/error');return new Response('<html><body>Existing error</body></html>',{headers:{'content-type':'text/html'}});};
 try{const r=await personStatusResponse(request(),404,apply);assert.equal(r.status,503);assert.match(await r.text(),/Existing error/);assert.equal(calls,2);}finally{globalThis.fetch=prior;}
});
test('total renderer outage and oversized HTML fail closed503 without recursion or upstream content',async()=>{
 const prior=globalThis.fetch;
 try{for(const mode of['throw','oversize']){let calls=0;globalThis.fetch=async()=>{calls++;if(mode==='throw')throw Error('PRIVATE');return new Response('<html>'+'.'.repeat(513*1024),{headers:{'content-type':'text/html'}});};const r=await personStatusResponse(request(),503,apply);assert.equal(r.status,503);assert.equal(await r.text(),'');assert.equal(calls,1);assert.equal(r.cookies.get('refreshed').value,'original-session');}}finally{globalThis.fetch=prior;}
});
test('direct status plumbing never invokes the screen-fetch helper again',async()=>{
 const prior=globalThis.fetch;globalThis.fetch=async()=>{throw Error('Recursive status render');};
 try{const{middleware}=await import('../src/middleware.ts');const r=await middleware(new NextRequest('https://app.invalid/status/error?lang=ja'));assert.equal(r.status,503);assert.equal(r.headers.get('x-middleware-next'),'1');}finally{globalThis.fetch=prior;}
});

test('trusted exact deployment beats canonical production and request Host without fallback',async()=>{
 assert.equal(personStatusOrigin(),deployment);
 for(const host of [undefined,'','https://unit-deployment.vercel.app','evil.invalid','app.vercel.app/other','app.vercel.app:443','user@app.vercel.app','app.vercel.app?next=x','-bad.vercel.app']){
  if(host===undefined)delete process.env.VERCEL_URL;else process.env.VERCEL_URL=host;
  let calls=0;const prior=globalThis.fetch;globalThis.fetch=async()=>{calls++;throw Error('No fallback fetch allowed');};
  try{assert.throws(()=>personStatusOrigin(),/Status deployment unavailable/);const r=await personStatusResponse(request(),404,apply);assert.equal(r.status,503);assert.equal(await r.text(),'');assert.equal(calls,0);assert.equal(r.cookies.get('refreshed').value,'original-session');}finally{globalThis.fetch=prior;}
 }
});
test('only explicit loopback local deployment is admitted outside Vercel',()=>{
 delete process.env.VERCEL;delete process.env.VERCEL_ENV;delete process.env.VERCEL_URL;
 process.env.NODE_ENV='production';process.env.MFA_TEST_DISPOSABLE='1';process.env.APP_URL='http://127.0.0.1:64780';assert.equal(personStatusOrigin(),'http://127.0.0.1:64780');
 for(const origin of ['https://noexcusesfoodapp.tech','http://attacker.invalid','http://user:secret@localhost:64780','http://localhost:64780/path','http://localhost:64780?x=y']){process.env.APP_URL=origin;assert.throws(()=>personStatusOrigin());}
 process.env.APP_URL='http://127.0.0.1:64780';delete process.env.MFA_TEST_DISPOSABLE;assert.throws(()=>personStatusOrigin());
});
test('404 and generic fallback receive the same caller deadline rather than resetting it',async()=>{
 const prior=globalThis.fetch,controller=new AbortController(),signals=[];
 globalThis.fetch=async(url,init)=>{signals.push(init.signal);if(signals.length===1)return new Response('PRIVATE',{status:500});return new Response('<html>Existing generic UI</html>',{headers:{'content-type':'text/html'}});};
 try{const r=await respond(request(),404,apply,controller.signal);assert.equal(r.status,503);assert.match(await r.text(),/Existing generic UI/);assert.deepEqual(signals,[controller.signal,controller.signal]);}finally{globalThis.fetch=prior;}
});
test('spent deadline never starts a new render or fallback budget',async()=>{
 const prior=globalThis.fetch;
 try{for(const spentBeforeFetch of [true,false]){const controller=new AbortController();let calls=0;if(spentBeforeFetch)controller.abort(Error('deadline'));
  globalThis.fetch=async(_url,init)=>{calls++;assert.equal(init.signal,controller.signal);controller.abort(Error('deadline'));return new Response('PRIVATE',{status:500});};
  const r=await respond(request(),404,apply,controller.signal);assert.equal(r.status,503);assert.equal(await r.text(),'');assert.equal(calls,spentBeforeFetch?0:1);assert.equal(r.cookies.get('refreshed').value,'original-session');
 }}finally{globalThis.fetch=prior;}
});
