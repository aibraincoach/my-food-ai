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
  const forwarded=(response.headers.get('x-middleware-override-headers')??'').split(',');
  for(const name of ['rsc','next-router-state-tree','next-router-prefetch','next-router-segment-prefetch','next-url'])assert.ok(!forwarded.includes(name));
 }finally{globalThis.fetch=prior;}
});
test('direct status route stays local and preserves public document privacy',async()=>{
 const prior=globalThis.fetch;globalThis.fetch=()=>{throw Error('No auth or screen fetch allowed');};
 try{const {middleware}=await import('../src/middleware.ts');for(const [path,status]of [['not-found',404],['error',503]]){
  const response=await middleware(new NextRequest('https://app.invalid/status/'+path+'?lang=ja'));
  assert.equal(response.status,status);assert.equal(response.headers.get('x-middleware-next'),'1');assert.equal(response.headers.get('cache-control'),'private, no-store');
 }}finally{globalThis.fetch=prior;}
});
