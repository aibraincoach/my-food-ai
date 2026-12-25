import {notInTables} from './fixtures/local-foods.mjs';
import test from 'node:test';import assert from 'node:assert/strict';
import {searchFoods,getFoodById,FDC_SEARCH_CACHE_KIND} from '../src/lib/fdc/client.ts';
import {encodeCacheFood} from '../src/lib/fdc/cache.ts';
const food={fdcId:77,description:'Synthetic rice',dataType:'Foundation',foodNutrients:[]};
for(const kind of ['search','detail'])for(const age of ['fresh','stale','missing','invalid','future'])test(`${kind} cache ${age}: strict freshness and successful refresh timestamp`,async t=>{
 const oldFetch=globalThis.fetch,oldEnv={FDC_API_KEY:process.env.FDC_API_KEY,NEXT_PUBLIC_SUPABASE_URL:process.env.NEXT_PUBLIC_SUPABASE_URL,SUPABASE_SECRET_KEY:process.env.SUPABASE_SECRET_KEY};
 Object.assign(process.env,{FDC_API_KEY:'synthetic',NEXT_PUBLIC_SUPABASE_URL:'http://127.0.0.1:9',SUPABASE_SECRET_KEY:'synthetic'});
 t.after(()=>{globalThis.fetch=oldFetch;for(const[k,v]of Object.entries(oldEnv)){if(v===undefined)delete process.env[k];else process.env[k]=v;}});
 let calls=0,writes=0;const now=Date.now(),times={fresh:new Date(now-1000).toISOString(),stale:new Date(now-31*86400000).toISOString(),invalid:'bad-date',future:new Date(now+60000).toISOString()};
 let row={fetched_at:times[age],response:kind==='search'?{kind:FDC_SEARCH_CACHE_KIND,query:'rice',payload:{foods:[encodeCacheFood(food)]}}:{kind:'fdc-detail-v2',fdcId:77,payload:encodeCacheFood(food)}};
 const db={from(table){assert.equal(table,'fdc_cache');return{select(columns){assert.equal(columns,'response,fetched_at');return this;},eq(){return this;},async maybeSingle(){return{data:row,error:null};},async upsert(next){row=next;writes++;return{error:null};}};}};
 notInTables(db);
 globalThis.fetch=async input=>{const u=new URL(input);if(u.pathname.endsWith('/model_calls'))return new Response(null,{status:201});assert.equal(u.origin,'https://api.nal.usda.gov');calls++;return Response.json(kind==='search'?{foods:[food]}:food);};
 const read=()=>kind==='search'?searchFoods(db,'rice'):getFoodById(db,77);
 await read();assert.equal(calls,age==='fresh'?0:kind==='search'?2:1);assert.equal(writes,age==='fresh'?0:1);
 if(age!=='fresh'){assert.equal(typeof row.fetched_at,'string');assert.ok(Date.parse(row.fetched_at)>=now);assert.ok(Date.parse(row.fetched_at)<=Date.now());}
 const before=calls;await read();assert.equal(calls,before,'successful refresh is reused');
});
test('stale detail is not silently served on refresh failure or overwritten',async t=>{
 const oldFetch=globalThis.fetch,old=process.env.FDC_API_KEY;process.env.FDC_API_KEY='synthetic';t.after(()=>{globalThis.fetch=oldFetch;if(old===undefined)delete process.env.FDC_API_KEY;else process.env.FDC_API_KEY=old;});
 let writes=0;const db={from(){return{select(){return this;},eq(){return this;},async maybeSingle(){return{data:{fetched_at:'2000-01-01T00:00:00Z',response:{kind:'fdc-detail-v2',fdcId:77,payload:encodeCacheFood(food)}},error:null};},async upsert(){writes++;}};}};
 notInTables(db);globalThis.fetch=async()=>{throw Error('SYNTHETIC_REFRESH_FAILURE');};await assert.rejects(getFoodById(db,77),/fdc: food database request failed/);assert.equal(writes,0);
});
