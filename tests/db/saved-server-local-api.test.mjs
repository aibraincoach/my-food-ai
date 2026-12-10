// Fully migrated disposable stack: real authenticated routes and exact fixture cleanup.
import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createClient} from '@supabase/supabase-js';
import {signInAsTestUser,signInTestClient} from '../../scripts/lib/session.mjs';
import {selectedResolution} from '../../src/lib/nutrition/resolution.ts';
import {FDC_SEARCH_CACHE_KIND,parseFoodDetail} from '../../src/lib/fdc/client.ts';
import {fixtureCache} from '../fixtures/fdc-cache-envelope.mjs';
import {listFixtureObjects} from '../fake-meta/storage-cleanup.mjs';
const checked=result=>{assert.ifError(result.error);return result.data;};

test('saved routes preserve full nutrition, enforce server writes and repair crafted legacy intake on the migrated stack',async()=>{
 assert.equal(process.env.MFA_TEST_DISPOSABLE,'1','Disposable stack required');
 for(const key of ['APP_URL','NEXT_PUBLIC_SUPABASE_URL','SUPABASE_DB_URL','TEST_FDC_FIXTURE_URL']){
  assert.ok(['localhost','127.0.0.1','[::1]'].includes(new URL(process.env[key]).hostname),key+' must be loopback');
 }
 const admin=createClient(process.env.NEXT_PUBLIC_SUPABASE_URL,process.env.SUPABASE_SECRET_KEY,{auth:{persistSession:false}});
 const {client:session,user}=await signInTestClient(2),{client:stranger}=await signInTestClient(1),cookie=await signInAsTestUser(2);
 const post=randomUUID(),item=randomUUID(),posts=new Set([post]),savedIds=new Set(),operations=new Set();
 const when=new Date(Date.now()-3600000).toISOString(),cacheKey='fdc-detail-v2:173227',searchCacheKey=FDC_SEARCH_CACHE_KIND+':black tea';
 let previousCache,previousSearchCache,cacheRead=false,cacheTouched=false,searchCacheRead=false,searchCacheTouched=false,failure;const cleanupErrors=[];
 const request=async(path,body)=>{
  const response=await fetch(process.env.APP_URL+path,{method:'POST',headers:{Cookie:cookie,'Content-Type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(30000)});
  const data=await response.json();if(data.postId??data.post_id)posts.add(data.postId??data.post_id);
  assert.equal(response.status,200,JSON.stringify(data));return data;
 };
 const save=async()=>{const saved=await request('/api/saved',{post_id:post});savedIds.add(saved.id);return saved.id;};
 const copy=async id=>{
  const operation=randomUUID();operations.add(operation);
  const result=await request(`/api/saved/${id}/log`,{operation_id:operation,owner_id:user.id,eaten_at:when,time_zone:'UTC'});return result.postId;
 };
 const intake=id=>session.from('intake_logs').select('kind,amount,ml,source').eq('post_id',id).then(checked);
 const current=id=>session.from('current_post_items').select('id,portion_text,portion_grams').eq('post_id',id).single().then(checked);
 try{
  const resolution={source:'selected',name:'Black tea',reference:'173227',matcherVersion:'saved-copy-fixture'};
  const nutrition={post_item_id:item,calories:0,protein_g:0,carbs_g:0,fat_g:0,fibre_g:0,sugar_g:0,sodium_mg:0,
   micronutrients:[{nutrientId:1057,nutrientName:'Caffeine',unitName:'MG',basis:'portion',value:60}],
   source_ref:'173227',food_category:'Beverages',record_description:'Beverages, tea, black, brewed, prepared with tap water',record_data_type:'SR Legacy',resolution};
  checked(await admin.from('posts').insert({id:post,user_id:user.id,caption:'Saved tea fixture '+post,eaten_at:when,status:'ready',analysis_initialized_at:when}));
  checked(await admin.from('post_items').insert({id:item,post_id:post,name:'Black tea',portion_grams:300,portion_text:'300 ml',source:'user'}));
  checked(await admin.from('item_nutrition').insert(nutrition));
  // The legacy tea intent must resolve through today's real cache decoder, never a provider.
  previousCache=checked(await admin.from('fdc_cache').select('*').eq('query',cacheKey).maybeSingle());cacheRead=true;
  const detail={fdcId:173227,description:nutrition.record_description,dataType:'SR Legacy',foodCategory:'Beverages',foodNutrients:
   [[1008,'Energy','KCAL',1],[1003,'Protein','G',0],[1005,'Carbohydrate','G',0],[1004,'Fat','G',0],[1079,'Fibre','G',0],[2000,'Sugar','G',0],[1093,'Sodium','MG',0],[1057,'Caffeine','MG',20]]
    .map(([id,name,unitName,amount])=>({nutrient:{id,name,unitName},amount}))};
  cacheTouched=true;checked(await admin.from('fdc_cache').upsert({query:cacheKey,response:fixtureCache({kind:'fdc-detail-v1',fdcId:173227,payload:detail})},{onConflict:'query'}));
  // Stale and physically detached sources run the real current selector against
  // this loopback fixture cache and scripted chooser, never a provider.
  previousSearchCache=checked(await admin.from('fdc_cache').select('*').eq('query',searchCacheKey).maybeSingle());searchCacheRead=true;
  searchCacheTouched=true;checked(await admin.from('fdc_cache').upsert({query:searchCacheKey,response:fixtureCache({kind:'fdc-search-v3',query:'black tea',payload:{foods:[parseFoodDetail(detail,173227)]}})},{onConflict:'query'}));
  // Independently pin every current canonical field. The old saved0kcal and
  // saved-copy-fixture stamp remain unchanged; they cannot certify new facts.
  const currentNutrition={post_item_id:null,calories:3,protein_g:0,carbs_g:0,fat_g:0,fibre_g:0,sugar_g:0,sodium_mg:0,
   micronutrients:[[1008,'Energy','KCAL',3],[1003,'Protein','G',0],[1005,'Carbohydrate','G',0],[1004,'Fat','G',0],[1079,'Fibre','G',0],[2000,'Sugar','G',0],[1093,'Sodium','MG',0],[1057,'Caffeine','MG',60]]
    .map(([nutrientId,nutrientName,unitName,value])=>({nutrientId,nutrientName,unitName,value,basis:'portion'})),
   source_ref:'173227',food_category:'beverages',record_description:nutrition.record_description,record_data_type:'SR Legacy',resolution:{...selectedResolution('Black tea','173227'),source:'copied'}};
  assert.deepEqual(Object.keys(currentNutrition).sort(),Object.keys(nutrition).sort(),'Every original nutrition column remains covered');


  const saved=await save(),snapshot=checked(await session.from('saved_meals').select('*').eq('id',saved).single());
  assert.equal(snapshot.items[0].nutrition.micronutrients[0].value,60);assert.ok(snapshot.drinks.length);assert.ok(snapshot.drinks.every(row=>row.source==='item'));
  for(const key of Object.keys(nutrition).filter(key=>key!=='post_item_id'))assert.deepEqual(snapshot.items[0].nutrition[key],nutrition[key],'Saved nutrition retains '+key);
  const copied=await copy(saved),copiedItem=await current(copied),copiedNutrition=checked(await admin.from('item_nutrition').select('*').eq('post_item_id',copiedItem.id).single());
  for(const key of Object.keys(currentNutrition))assert.deepEqual(copiedNutrition[key],key==='post_item_id'?copiedItem.id:currentNutrition[key],'Copied nutrition uses current canonical '+key);
  assert.notEqual(copiedNutrition.calories,nutrition.calories,'Stale saved numbers cannot replace current canonical calories');assert.notEqual(copiedNutrition.resolution.matcherVersion,resolution.matcherVersion,'Stale matching certificate must be renewed');
  assert.deepEqual(await intake(copied),[{kind:'caffeine',amount:60,ml:300,source:'item'}]);

  const forged=[{source:'sheet',kind:'caffeine',label:'Black tea, mug',amount:7,ml:300}],deniedId=randomUUID();savedIds.add(deniedId);
  const denied=await session.from('saved_meals').insert({id:deniedId,user_id:user.id,name:'Forbidden raw fixture',items:snapshot.items,drinks:forged});assert.equal(denied.error?.code,'42501');
  const guardedSnapshot=checked(await session.from('saved_meals').select('*').eq('id',saved).single());
  const update=await session.from('saved_meals').update({drinks:forged}).eq('id',saved).select('id');assert.ifError(update.error);assert.deepEqual(update.data,[]);
  assert.deepEqual(checked(await session.from('saved_meals').select('*').eq('id',saved).single()),guardedSnapshot,'Raw update must leave the owned snapshot untouched');
  assert.deepEqual(checked(await stranger.from('saved_meals').select('id').eq('id',saved)),[]);

  // Only the service seeds crafted legacy blobs; ordinary owner writes stay refused.
  for(const [label,ml,known]of [['Water, glass',500,true],['Water, glass',501,false],['Mystery brew, cup',240,false]]){
   const items=[{name:label,portion_text:'250 g',portion_grams:250,nutrition:{calories:0,protein_g:0,carbs_g:0,fat_g:0,fibre_g:0,sugar_g:0,sodium_mg:0,source_ref:'user:drink-tile',
    micronutrients:[{nutrientId:1051,nutrientName:'Water',unitName:'G',basis:'portion',value:250},{nutrientId:1057,nutrientName:'Caffeine',unitName:'MG',basis:'portion',value:7}]}}];
   checked(await admin.from('saved_meals').update({items,drinks:[{source:'sheet',kind:'caffeine',label,amount:7,ml}]}).eq('id',saved));
   const result=await copy(saved),own=await current(result),rows=await intake(result),n=checked(await admin.from('item_nutrition').select('*').eq('post_item_id',own.id).single());
   assert.equal(own.portion_grams,null);
   if(known){assert.deepEqual(rows,[{kind:'water',amount:500,ml:500,source:'sheet'}]);assert.equal(own.portion_text,'500 ml');}
   else{assert.deepEqual(rows,[]);assert.equal(own.portion_text,null);for(const column of ['calories','protein_g','carbs_g','fat_g','fibre_g','sugar_g','sodium_mg'])assert.equal(n[column],null,'Explicit unavailable drink has no invented '+column);assert.match(n.source_ref,/^unavailable:no_match:/);assert.deepEqual(n.micronutrients,[]);assert.equal(n.record_description,null);assert.equal(n.record_data_type,null);}
  }
  checked(await admin.from('saved_meals').update({items:snapshot.items,drinks:forged}).eq('id',saved));
  assert.deepEqual(await intake(await copy(saved)),[{kind:'caffeine',amount:60,ml:300,source:'sheet'}],'Legacy forged7mg must resolve to the server reference60mg');

  assert.equal(await save(),saved,'Service save updates its existing snapshot despite revoked owner UPDATE');
  const refreshed=checked(await session.from('saved_meals').select('*').eq('id',saved).single());assert.ok(refreshed.drinks.every(row=>row.source==='item'));
  checked(await admin.from('saved_meals').delete().eq('id',saved).eq('user_id',user.id));
  const recreated=await save();assert.notEqual(recreated,saved,'Service save can create after the old fixture snapshot is removed');
  assert.deepEqual(await intake(await copy(recreated)),[{kind:'caffeine',amount:60,ml:300,source:'item'}]);
  checked(await admin.from('posts').delete().eq('id',post).eq('user_id',user.id));
  assert.equal(checked(await session.from('saved_meals').select('source_post_id').eq('id',recreated).single()).source_post_id,null);
  assert.deepEqual(await intake(await copy(recreated)),[{kind:'caffeine',amount:60,ml:300,source:'item'}],'The retained snapshot remains usable after its original meal is deleted');
 }catch(error){failure=error;}finally{
  const clean=async work=>{try{await work();}catch(error){cleanupErrors.push(error);}};
  await clean(async()=>{if(operations.size){const receipts=checked(await admin.from('copy_post_operations').select('post_id').eq('user_id',user.id).in('operation_id',[...operations]));for(const receipt of receipts)if(receipt.post_id)posts.add(receipt.post_id);}});
  for(const id of posts)await clean(async()=>{const bucket=admin.storage.from('media'),objects=await listFixtureObjects(bucket,`${user.id}/${id}`);if(objects.length)checked(await bucket.remove(objects));});
  await clean(async()=>{if(operations.size)checked(await admin.from('copy_post_operations').delete().eq('user_id',user.id).in('operation_id',[...operations]));});
  await clean(async()=>{if(savedIds.size)checked(await admin.from('saved_meals').delete().eq('user_id',user.id).in('id',[...savedIds]));});
  await clean(async()=>{checked(await admin.from('posts').delete().eq('user_id',user.id).in('id',[...posts]));});
  await clean(async()=>{if(cacheTouched){if(previousCache)checked(await admin.from('fdc_cache').upsert(previousCache,{onConflict:'query'}));else checked(await admin.from('fdc_cache').delete().eq('query',cacheKey));}});
  await clean(async()=>{if(searchCacheTouched){if(previousSearchCache)checked(await admin.from('fdc_cache').upsert(previousSearchCache,{onConflict:'query'}));else checked(await admin.from('fdc_cache').delete().eq('query',searchCacheKey));}});
  await clean(async()=>{
   assert.deepEqual(checked(await admin.from('posts').select('id').eq('user_id',user.id).in('id',[...posts])),[]);
   if(savedIds.size)assert.deepEqual(checked(await admin.from('saved_meals').select('id').eq('user_id',user.id).in('id',[...savedIds])),[]);
   if(operations.size)assert.deepEqual(checked(await admin.from('copy_post_operations').select('operation_id').eq('user_id',user.id).in('operation_id',[...operations])),[]);
   assert.deepEqual(checked(await admin.from('saved_copy_repair_receipts').select('post_id').in('post_id',[...posts])),[]);
   if(cacheRead)assert.deepEqual(checked(await admin.from('fdc_cache').select('*').eq('query',cacheKey).maybeSingle()),previousCache??null);
   if(searchCacheRead)assert.deepEqual(checked(await admin.from('fdc_cache').select('*').eq('query',searchCacheKey).maybeSingle()),previousSearchCache??null);
  });
  await clean(()=>session.auth.signOut({scope:'local'}));await clean(()=>stranger.auth.signOut({scope:'local'}));
 }
 if(failure&&cleanupErrors.length)throw new AggregateError([failure,...cleanupErrors],'Saved-copy coverage and fixture cleanup failed');
 if(failure)throw failure;if(cleanupErrors.length)throw new AggregateError(cleanupErrors,'Saved-copy fixture cleanup failed');
});
