import test from 'node:test';
import assert from 'node:assert/strict';
import {NextRequest} from 'next/server.js';
import {personStatusResponse} from '../src/lib/auth/person-status.ts';

for(const status of [404,503])for(const lang of ['en','ja'])test(`local ${status} ${lang} uses existing screen without deployment HTTP`,async()=>{
 const request=new NextRequest('https://app.invalid/people/missing?returnTo=https://foreign.invalid');
 request.cookies.set('lang',lang);request.headers.set('x-mfa-shell-locale','spoofed');
 for(const name of ['RSC','Next-Router-State-Tree','Next-Router-Prefetch','Next-Router-Segment-Prefetch','Next-Url'])request.headers.set(name,'PRIVATE');
 const prior=globalThis.fetch;globalThis.fetch=()=>{throw Error('INTERNAL_HTTP_FORBIDDEN');};
 try{
  const response=personStatusResponse(request,status,r=>{r.cookies.set('refreshed','fixture-session',{httpOnly:true});return r;});
  const target=new URL(response.headers.get('x-middleware-rewrite'));
  assert.equal(response.status,status);assert.equal(target.origin,'https://app.invalid');
  assert.equal(target.pathname,status===404?'/status/not-found':'/status/error');assert.equal(target.search,'');
  assert.equal(response.headers.get('cache-control'),'private, no-store');assert.equal(response.headers.get('location'),null);
  assert.equal(response.cookies.get('refreshed').value,'fixture-session');
  assert.equal(response.headers.get('x-middleware-request-x-mfa-shell-locale'),lang);
  for(const name of ['rsc','next-router-state-tree','next-router-prefetch','next-router-segment-prefetch','next-url'])assert.equal(response.headers.get('x-middleware-request-'+name),'PRIVATE');
 }finally{globalThis.fetch=prior;}
});
test('direct status route stays local and preserves public document privacy',async()=>{
 const prior=globalThis.fetch;globalThis.fetch=()=>{throw Error('No auth or screen fetch allowed');};
 try{const {middleware}=await import('../src/middleware.ts');for(const [path,status]of [['not-found',404],['error',503]]){
  const response=await middleware(new NextRequest('https://app.invalid/status/'+path+'?lang=ja'));
  assert.equal(response.status,status);assert.equal(response.headers.get('x-middleware-next'),'1');assert.equal(response.headers.get('cache-control'),'private, no-store');
 }}finally{globalThis.fetch=prior;}
});

for(const key of ['', 'abcdefghijklmnop'])test(`local rewrite preserves single RSC protocol key ${key?'nonempty':'initial empty'} but no other query`,()=>{
 const request=new NextRequest('https://app.invalid/people/missing?private=DROP&_rsc='+key);
 const response=personStatusResponse(request,404,r=>r),url=new URL(response.headers.get('x-middleware-rewrite'));
 assert.equal(url.searchParams.get('_rsc'),key);assert.deepEqual([...url.searchParams.keys()],['_rsc']);
});
for(const query of ['_rsc=a&_rsc=b','_rsc'+'='+'a'.repeat(65)])test('invalid or duplicated protocol key is not forwarded: '+query.length,()=>{
 const response=personStatusResponse(new NextRequest('https://app.invalid/people/missing?'+query),404,r=>r);
 assert.equal(new URL(response.headers.get('x-middleware-rewrite')).search,'');
});

test('raw framework URL retains loopback identity and the initial protocol key when normalization is disabled',()=>{
 const prior=process.env.__NEXT_NO_MIDDLEWARE_URL_NORMALIZE;process.env.__NEXT_NO_MIDDLEWARE_URL_NORMALIZE='1';
 try{const request=new NextRequest('http://127.0.0.1:65160/people/missing?_rsc=');request.headers.set('RSC','1');
  const response=personStatusResponse(request,404,r=>r),target=new URL(response.headers.get('x-middleware-rewrite'));
  assert.equal(target.origin,'http://127.0.0.1:65160');assert.equal(target.pathname,'/status/not-found');assert.equal(target.search,'?_rsc=');
 }finally{if(prior===undefined)delete process.env.__NEXT_NO_MIDDLEWARE_URL_NORMALIZE;else process.env.__NEXT_NO_MIDDLEWARE_URL_NORMALIZE=prior;}
});
