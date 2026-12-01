import {fixtureCache} from './fixtures/fdc-cache-envelope.mjs';
// node --import tsx --env-file=.env.local --test tests/drink-tiles-route.test.mjs
// Requires a locally served build and disposable database with migration 0037.
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import assert from 'node:assert/strict';
import {createClient} from '@supabase/supabase-js';
import {signInAsTestUser} from '../scripts/lib/session.mjs';
import {DRINK_TILES} from '../src/lib/intake/intake.ts';

const checked=result=>{assert.ifError(result.error);return result.data;};
test('actual intake route commits all six server tiles and rejects retired kind-only and invalid tile inputs',async(t)=>{
 const origin=process.env.APP_URL;
 for(const endpoint of [origin,process.env.NEXT_PUBLIC_SUPABASE_URL])assert.ok(['localhost','127.0.0.1','[::1]'].includes(new URL(endpoint).hostname),'Disposable local stack required.');
 const db=createClient(process.env.NEXT_PUBLIC_SUPABASE_URL,process.env.SUPABASE_SECRET_KEY,{auth:{persistSession:false}});
 const cookie=await signInAsTestUser(),ids=[],operations=[];
 const intent=body=>{const operation_id=randomUUID();operations.push(operation_id);return{time_zone:'UTC',...body,operation_id};};
 const counts=async(auth)=>{const response=await fetch(`${origin}/api/intake/tile-counts`,{headers:{Cookie:auth}});assert.equal(response.status,200);return response.json();};
 const otherCookie=await signInAsTestUser(2);
 let before;
 const otherBefore=await counts(otherCookie);
 const anonymous=await fetch(`${origin}/api/intake/tile-counts`);assert.equal(anonymous.status,401);
 // Explicit synthetic FDC search cache fixtures prevent real USDA traffic.
 const queries=['Coffee, brewed from grounds, prepared with tap water','Coffee, brewed, espresso, restaurant-prepared','Beverages, tea, black, brewed, prepared with tap water','Beverages, carbonated, cola, regular'];
 const fixtures=queries.map((description,i)=>{const query=description.toLowerCase();return{query:`fdc-search-v4:${query}`,response:fixtureCache({kind:'fdc-search-v3',query,payload:{foods:[{fdcId:9900370+i,description,dataType:'SR Legacy',foodNutrients:[{nutrientId:1008,nutrientName:'Energy',unitName:'KCAL',value:i===3?42:1},{nutrientId:1003,nutrientName:'Protein',unitName:'G',value:0},{nutrientId:1004,nutrientName:'Total lipid (fat)',unitName:'G',value:0},{nutrientId:1005,nutrientName:'Carbohydrate, by difference',unitName:'G',value:0}]}]}})};});
 fixtures.push(...JSON.parse(readFileSync(new URL('./fixtures/tea-usda-records.json',import.meta.url),'utf8')).map(payload=>({query:`fdc-detail-v2:${payload.fdcId}`,response:fixtureCache({kind:'fdc-detail-v1',fdcId:payload.fdcId,payload})})));
 const prior=checked(await db.from('fdc_cache').select('*').in('query',fixtures.map(x=>x.query)));
 try{
  checked(await db.from('fdc_cache').upsert(fixtures,{onConflict:'query'}));
  await t.test('Coffee accepts USDA 171890 without from grounds and stores 95 mg caffeine',async()=>{
   const coffeeQuery=fixtures[0].query;
   const coffee=structuredClone(fixtures[0]);
   coffee.response.payload.foods[0].fdcId=171890;
   coffee.response.payload.foods[0].description='Beverages, coffee, brewed, prepared with tap water';
   checked(await db.from('fdc_cache').upsert(coffee,{onConflict:'query'}));
   try{
    const response=await fetch(`${origin}/api/intake/post`,{method:'POST',headers:{Cookie:cookie,'Content-Type':'application/json'},body:JSON.stringify(intent({tile:1})),signal:AbortSignal.timeout(90000)});
    const result=await response.json();if(result.post_id)ids.push(result.post_id);
    assert.equal(response.status,201,JSON.stringify(result));
    const intake=checked(await db.from('intake_logs').select('amount,ml').eq('post_id',result.post_id).single());
    assert.deepEqual(intake,{amount:95,ml:240});
    const item=checked(await db.from('post_items').select('id').eq('post_id',result.post_id).single());
    const nutrition=checked(await db.from('item_nutrition').select('micronutrients,source_ref').eq('post_item_id',item.id).single());
    assert.equal(nutrition.micronutrients.find(row=>row.nutrientId===1057).value,95);
    assert.equal(nutrition.source_ref,'171890');
   }finally{
    checked(await db.from('fdc_cache').upsert(fixtures.find(row=>row.query===coffeeQuery),{onConflict:'query'}));
   }
  });
  for(const [body,expected] of [...DRINK_TILES.map((tile,index)=>[{tile:index},{label:`${index===3?'Black tea':tile.name}, ${tile.size}`,kind:tile.kind,ml:tile.ml,caffeineMg:tile.caffeineMg}]),...[['tea-green',36],['tea-oolong',48]].map(([tea_id,caffeineMg])=>[{tile:3,tea_id},{label:`${tea_id==='tea-green'?'Green':'Oolong'} tea, mug`,kind:'caffeine',ml:300,caffeineMg}]),[{tile:1,ml:350},{label:'Coffee, large',kind:'caffeine',ml:350,caffeineMg:138}]]){
   if(body.tile===1&&body.ml===350)before=await counts(cookie);
   const request=intent(body);
   const r=await fetch(`${origin}/api/intake/post`,{method:'POST',headers:{Cookie:cookie,'Content-Type':'application/json'},body:JSON.stringify(request),signal:AbortSignal.timeout(90000)});
   const result=await r.json();if(result.post_id)ids.push(result.post_id);assert.equal(r.status,201,JSON.stringify({body,result}));assert.equal(typeof result.post_id,'string');
   if(body.tile===3&&!body.tea_id){
    const replay=await fetch(`${origin}/api/intake/post`,{method:'POST',headers:{Cookie:cookie,'Content-Type':'application/json'},body:JSON.stringify(request)});
    assert.equal(replay.status,201);assert.equal((await replay.json()).post_id,result.post_id);
    const changed=await fetch(`${origin}/api/intake/post`,{method:'POST',headers:{Cookie:cookie,'Content-Type':'application/json'},body:JSON.stringify({...request,tea_id:'tea-green'})});assert.equal(changed.status,409);
    assert.equal(checked(await db.from('intake_logs').select('id').eq('post_id',result.post_id)).length,1);
   }
   const row=checked(await db.from('intake_logs').select('kind,ml,amount,label').eq('post_id',result.post_id).single());
   assert.deepEqual(row,{kind:expected.kind,ml:expected.ml,amount:expected.kind==='water'?expected.ml:expected.caffeineMg,label:expected.label});
   const items=checked(await db.from('post_items').select('id').eq('post_id',result.post_id));assert.equal(items.length,1);
   const nutrition=checked(await db.from('item_nutrition').select('calories,micronutrients,source_ref').eq('post_item_id',items[0].id).single());
   if(expected.kind==='water')assert.equal(Number(nutrition.calories),0);
   else assert.equal(nutrition.micronutrients.find(x=>x.nutrientId===1057).value,expected.caffeineMg);
   if(body.tile===3)assert.equal(nutrition.source_ref,body.tea_id==='tea-green'?'171917':body.tea_id==='tea-oolong'?'174120':'173227');
  }
  for(const body of [{tile:9},{tile:1,ml:300},{kind:'water',ml:330},{tile:1,tea_id:'tea-green'},{tile:3,tea_id:'tea-matcha'}]){
   const invalid=await fetch(`${origin}/api/intake/post`,{method:'POST',headers:{Cookie:cookie,'Content-Type':'application/json'},body:JSON.stringify(intent(body))});assert.equal(invalid.status,400);
  }
  const after=await counts(cookie);
  assert.deepEqual(after.counts,before.counts.map((count,index)=>count+(index===1?1:0)));
  assert.deepEqual(await counts(otherCookie),otherBefore,'another account never inherits the first account’s counts');
  const owner=checked(await db.from('posts').select('user_id').eq('id',ids[0]).single()).user_id;
  const preferenceBefore=await counts(cookie);
  for(const [label,source]of [['Tea, mug','sheet'],['Black tea, mug','item'],['Tea cake','sheet']]){
   const post=checked(await db.from('posts').insert({user_id:owner,status:'ready',render_time_zone:'UTC'}).select('id').single());ids.push(post.id);
   const item=checked(await db.from('post_items').insert({post_id:post.id,name:label,source:'user'}).select('id').single());
   checked(await db.from('intake_logs').insert({user_id:owner,post_id:post.id,source,post_item_id:source==='item'?item.id:null,kind:'caffeine',amount:1,ml:300,label,logged_at:new Date().toISOString()}));
  }
  const preferenceAfter=await counts(cookie);assert.deepEqual(preferenceAfter.counts,preferenceBefore.counts.map((n,index)=>n+(index===3?1:0)),'Only the old exact sheet tea label enters the preference bucket');
  assert.deepEqual(await counts(otherCookie),otherBefore,'the added labels affect only their owner');

 }finally{
  if(ids.length)checked(await db.from('posts').delete().in('id',ids));
  if(operations.length)checked(await db.from('drink_post_operations').delete().in('operation_id',operations));
  checked(await db.from('fdc_cache').delete().in('query',fixtures.map(x=>x.query)));
  if(prior.length)checked(await db.from('fdc_cache').insert(prior));
 }
});
