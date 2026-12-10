import test from'node:test';import assert from'node:assert/strict';import{NextRequest}from'next/server.js';
import{personStatusResponse}from'../src/lib/auth/person-status.ts';import{SITE_URL}from'../src/lib/brand.ts';
const request=()=>{const r=new NextRequest('https://attacker.invalid/people/missing');r.cookies.set('lang','ja');r.cookies.set('sb-auth-token','PRIVATE');r.headers.set('authorization','Bearer PRIVATE');r.headers.set('RSC','1');return r;};
const apply=r=>{r.cookies.set('refreshed','original-session',{httpOnly:true});return r;};
test('final HTML status uses only trusted origin/fixed path/locale and never upstream cookies or caller credentials',async()=>{
 const prior=globalThis.fetch;let calls=0;
 globalThis.fetch=async(url,init)=>{
  calls++;assert.equal(url.origin,SITE_URL);assert.equal(url.pathname,'/status/not-found');assert.equal(url.search,'?lang=ja');assert.deepEqual(init.headers,{accept:'text/html'});assert.equal(init.credentials,'omit');assert.equal(init.redirect,'error');assert.equal(init.cache,'no-store');assert.ok(init.signal);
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
