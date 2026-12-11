// AUTHORED UNRUN: actual local PostgREST cache rows, synthetic USDA transport only.
import test from 'node:test';import assert from 'node:assert/strict';import{createClient}from'@supabase/supabase-js';
import {searchFoods,getFoodById,FDC_SEARCH_CACHE_KIND}from'../../src/lib/fdc/client.ts';import{encodeCacheFood}from'../../src/lib/fdc/cache.ts';import{traceContext}from'../../src/lib/trace/context.ts';import{abortSignals}from'../../src/lib/cancellation.ts';
test('real cache rows expire, refresh both paths and persist a reusable replacement timestamp',{timeout:15000},async()=>{
 assert.equal(process.env.MFA_TEST_DISPOSABLE,'1');const base=process.env.NEXT_PUBLIC_SUPABASE_URL;assert.ok(base&&['127.0.0.1','localhost','[::1]'].includes(new URL(base).hostname));
 const scope=abortSignals.scope([],10000),originalFetch=globalThis.fetch,oldKey=process.env.FDC_API_KEY;let attempted=false,calls=0;
 const id=9901565,name='retention_ttl_fixture_1565',keys=[`${FDC_SEARCH_CACHE_KIND}:${name}`,`fdc-detail-v2:${id}`],food={fdcId:id,description:'Owned synthetic cache fixture',dataType:'Foundation',foodNutrients:[]};
 const db=createClient(base,process.env.SUPABASE_SECRET_KEY,{auth:{persistSession:false,autoRefreshToken:false},global:{fetch:(input,init)=>originalFetch(input,{...init,signal:scope.signal})}});
 const checked=result=>{if(result.error)throw Error('LOCAL_CACHE_FIXTURE_IO');return result.data;};
 try{
  assert.deepEqual(checked(await db.from('fdc_cache').select('query').in('query',keys)),[],'Do not adopt existing cache fixture keys');
  attempted=true;checked(await db.from('fdc_cache').insert([{query:keys[0],fetched_at:new Date(Date.now()-1000).toISOString(),response:{kind:FDC_SEARCH_CACHE_KIND,query:name,payload:{foods:[encodeCacheFood(food)]}}},{query:keys[1],fetched_at:new Date(Date.now()-1000).toISOString(),response:{kind:'fdc-detail-v2',fdcId:id,payload:encodeCacheFood(food)}}]));
  process.env.FDC_API_KEY='owned-synthetic';globalThis.fetch=async(input,init)=>{
   const u=new URL(typeof input==='string'||input instanceof URL?input:input.url);
   if(u.origin===new URL(base).origin)return originalFetch(input,{...init,signal:scope.signal});
   assert.equal(u.origin,'https://api.nal.usda.gov');assert.ok(u.pathname==='/fdc/v1/foods/search'||u.pathname===`/fdc/v1/food/${id}`);calls++;return Response.json(u.pathname.endsWith('/search')?{foods:[food]}:food);
  };
  await traceContext.run({postId:null,traceRows:[]},async()=>{
   assert.equal((await searchFoods(db,name,scope.signal))[0].fdcId,id);assert.equal((await getFoodById(db,id,scope.signal)).fdcId,id);assert.equal(calls,0);
   checked(await db.from('fdc_cache').update({fetched_at:'2000-01-01T00:00:00Z'}).in('query',keys));const before=Date.now();
   await searchFoods(db,name,scope.signal);await getFoodById(db,id,scope.signal);assert.equal(calls,3,'two search windows plus one exact detail');
   const rows=checked(await db.from('fdc_cache').select('query,fetched_at').in('query',keys));assert.equal(rows.length,2);assert.ok(rows.every(row=>Date.parse(row.fetched_at)>=before));
   await searchFoods(db,name,scope.signal);await getFoodById(db,id,scope.signal);assert.equal(calls,3,'replacement timestamps survive real database upserts');
  });
 }finally{
  globalThis.fetch=originalFetch;if(oldKey===undefined)delete process.env.FDC_API_KEY;else process.env.FDC_API_KEY=oldKey;scope.abort();scope.dispose();
  if(attempted){const cleanupScope=abortSignals.scope([],3000);try{const cleanup=createClient(base,process.env.SUPABASE_SECRET_KEY,{auth:{persistSession:false,autoRefreshToken:false},global:{fetch:(input,init)=>originalFetch(input,{...init,signal:cleanupScope.signal})}});checked(await cleanup.from('fdc_cache').delete().in('query',keys));assert.deepEqual(checked(await cleanup.from('fdc_cache').select('query').in('query',keys)),[]);}finally{cleanupScope.abort();cleanupScope.dispose();}}
 }
});
