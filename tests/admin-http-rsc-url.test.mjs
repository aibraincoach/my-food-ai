import {prepareFlightRouterStateForRequest} from 'next/dist/client/flight-data-helpers.js';
import {parseAndValidateFlightRouterState} from 'next/dist/server/app-render/parse-and-validate-flight-router-state.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import {computeCacheBustingSearchParam} from 'next/dist/shared/lib/router/utils/cache-busting-search-param.js';
import {adminHttpRequestUrl as url,ADMIN_STATIC_PREFETCH_HEADERS,adminPersonNavigationHeaders} from './fixtures/admin-http-rsc-url.mjs';
const base='http://127.0.0.1:64660',path='/admin/people/synthetic-id';
test('initial RSC requests use installed hash for precisely sent headers, including headerless denial cases',async()=>{
 for(const [headers,args] of [[{RSC:'1'},[undefined,undefined,undefined,undefined]],[{RSC:'1','Next-Router-Prefetch':'1'},['1',undefined,undefined,undefined]],[{rsc:'1','next-router-prefetch':'2','Next-Router-Segment-Prefetch':'/segment','Next-Router-State-Tree':'fixture-tree','Next-Url':'/admin'},['2','/segment','fixture-tree','/admin']]]){
  const result=new URL(await url(base,path,headers));assert.equal(result.origin,base);assert.equal(result.pathname,path);assert.deepEqual([...result.searchParams.keys()],['_rsc']);assert.equal(result.searchParams.get('_rsc'),await computeCacheBustingSearchParam(...args));
 }
 assert.equal(new URL(await url(base,path,{RSC:'1'})).search,'?_rsc=');
 assert.notEqual(new URL(await url(base,path,{RSC:'1','Next-Router-Prefetch':'1'})).searchParams.get('_rsc'),'');
});
test('ordinary requests retain their URL and RSC updates retain other query parameters',async()=>{
 assert.equal(await url(base,path+'?page=2',{}),base+path+'?page=2');
 const result=new URL(await url(base,path+'?page=2&_rsc=stale',{RSC:'1'}));assert.equal(result.searchParams.get('page'),'2');assert.equal(result.searchParams.get('_rsc'),'');assert.equal(result.searchParams.getAll('_rsc').length,1);
});

test('static route-tree prefetch sends exact installed client headers and hashes that segment',async()=>{
 assert.deepEqual(ADMIN_STATIC_PREFETCH_HEADERS,{RSC:'1','Next-Router-Prefetch':'1','Next-Router-Segment-Prefetch':'/_tree'});
 assert.equal(Object.isFrozen(ADMIN_STATIC_PREFETCH_HEADERS),true);
 const result=new URL(await url(base,path,ADMIN_STATIC_PREFETCH_HEADERS));
 assert.equal(result.searchParams.get('_rsc'),await computeCacheBustingSearchParam('1','/_tree',undefined,undefined));
 assert.notEqual(result.searchParams.get('_rsc'),await computeCacheBustingSearchParam('1',undefined,undefined,undefined));
});

test('separate live navigation uses installed current-tree serialization and no static prefetch header',async()=>{
 const headers=adminPersonNavigationHeaders(),tree=['',{children:['admin',{children:['people',{children:['__PAGE__',{}]}]}]}];
 assert.equal(headers.RSC,'1');assert.equal(headers['Next-Router-Prefetch'],undefined);assert.equal(headers['Next-Router-Segment-Prefetch'],undefined);
 assert.equal(headers['Next-Router-State-Tree'],prepareFlightRouterStateForRequest(tree));assert.deepEqual(parseAndValidateFlightRouterState(headers['Next-Router-State-Tree']),tree);
 const result=new URL(await url(base,path,headers));assert.equal(result.searchParams.get('_rsc'),await computeCacheBustingSearchParam(undefined,undefined,headers['Next-Router-State-Tree'],undefined));
 assert.notEqual(result.searchParams.get('_rsc'),await computeCacheBustingSearchParam('1','/_tree',undefined,undefined));
});
