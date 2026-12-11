// Real owned SQL/PostgREST + same local scripted model call + actual analysis,
// resolution, fenced persistence, traces and actual NutritionTable render.
// This is not a production-model or production-product acceptance claim.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {createRequire} from 'node:module';
import {execFileSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {createClient} from '@supabase/supabase-js';
import {analyzePost} from '../src/lib/pipeline/analyze.ts';
import {persistAnalysis} from '../src/lib/pipeline/persist.ts';
import {traceContext} from '../src/lib/trace/context.ts';
import {fixtureCache} from './fixtures/fdc-cache-envelope.mjs';
import {renderNutritionTable} from './fixtures/render-nutrition-table.mjs';
import {listFixtureObjects} from './fake-meta/storage-cleanup.mjs';
const require=createRequire(import.meta.url),{NextIntlClientProvider}=require('next-intl'),ItemRows=require('../src/components/ItemRows.tsx').default;
const checked=result=>{assert.ifError(result.error);return result.data;};

test('owned JA analysis selects real MEXT01088 while EN/NULL retain identical USDA path and hidden key stays out of rendering',{timeout:60000},async()=>{
 assert.equal(process.env.MFA_TEST_DISPOSABLE,'1');
 const connection=process.env.TEST_SQL_DATABASE_URL,url=process.env.NEXT_PUBLIC_SUPABASE_URL,model=process.env.MODEL_API_BASE_URL;
 for(const endpoint of [connection,url,model])assert.ok(endpoint&&['127.0.0.1','localhost','[::1]'].includes(new URL(endpoint).hostname),'Owned disposable SQL/HTTP/scripted model required');
 const admin=createClient(url,process.env.SUPABASE_SECRET_KEY,{auth:{persistSession:false,autoRefreshToken:false}}),owner=randomUUID(),posts=[],caption='Owned scripted rice control';
 const sql=body=>execFileSync('psql',['-XqAt','--dbname',connection,'-v','ON_ERROR_STOP=1'],{input:body,encoding:'utf8',timeout:5000,env:{PATH:process.env.PATH,PGPASSFILE:'/dev/null',PGCONNECT_TIMEOUT:'2',PGOPTIONS:'-c statement_timeout=3000 -c lock_timeout=1000'}}).trim(),quote=value=>"'"+String(value).replaceAll("'","''")+"'";
 const key='fdc-search-v4:cooked rice',prior=checked(await admin.from('fdc_cache').select('*').eq('query',key)),originalFetch=globalThis.fetch;
 const mode=async value=>{const response=await originalFetch(new URL('/__fixture',model),{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({mode:value}),signal:AbortSignal.timeout(3000)});assert.equal(response.status,200);};
 let setup=false;
 try{
  const catalog=await admin.from('jp_foods').select('food_number',{count:'exact',head:true});assert.ifError(catalog.error);assert.equal(catalog.count,2538,'Root must install the current bound catalog in this owned verifier DB first');
  const rice=checked(await admin.from('jp_foods').select('nutrients,identity_status').eq('food_number','01088').single());assert.equal(rice.identity_status,'joined');assert.equal(rice.nutrients['1008'].value,156);
  sql(`begin;insert into auth.users(id)values(${quote(owner)});insert into profiles(id,handle)values(${quote(owner)},${quote('analysis-'+owner)});commit;`);setup=true;
  const food={fdcId:99001221,description:'Rice, white, cooked',dataType:'SR Legacy',foodCategory:'Cereal Grains and Pasta',foodNutrients:[[1008,'Energy','KCAL',130],[1003,'Protein','G',2],[1004,'Total lipid (fat)','G',1],[1005,'Carbohydrate','G',28],[1079,'Fiber','G',1],[2000,'Sugars','G',0],[1093,'Sodium','MG',0]].map(([nutrientId,nutrientName,unitName,value])=>({nutrientId,nutrientName,unitName,value}))};
  checked(await admin.from('fdc_cache').upsert({query:key,response:fixtureCache({kind:'fdc-search-v3',query:'cooked rice',payload:{foods:[food]}})},{onConflict:'query'}));
  await mode('author-locale-mext');
  const allowed=new Set([new URL(url).origin,new URL(model).origin]);
  globalThis.fetch=(input,init)=>{const target=new URL(typeof input==='string'||input instanceof URL?input:input.url);assert.ok(target.protocol==='data:'||allowed.has(target.origin),'No external model/supplier request is allowed: '+target.origin);return originalFetch(input,init);};
  const outcomes=[];
  for(const locale of ['ja','en',null]){
   const post=randomUUID(),job=randomUUID();posts.push(post);
   if(locale===null)sql(`begin;insert into posts(id,user_id,caption,status,eaten_at,render_time_zone)values(${quote(post)},${quote(owner)},${quote(caption)},'processing',now(),'UTC');insert into jobs(id,post_id,kind,status,run_after,started_at)values(${quote(job)},${quote(post)},'analyze','running','2099-01-01',now());update posts set active_job_id=${quote(job)} where id=${quote(post)};commit;`);
   else{
    const args={p_operation_id:post,p_user_id:owner,p_caption:caption,p_eaten_at:new Date().toISOString(),p_shots:[],p_location:null,p_not_eaten_positions:[],p_save_as_meal:false,p_render_zone:'UTC'};
    sql(`begin;select public.publish_authored_post('upload_reserve',${quote(JSON.stringify(args))}::jsonb,${quote(locale)});select public.publish_authored_post('upload_publish',${quote(JSON.stringify({p_operation_id:post,p_user_id:owner}))}::jsonb,${quote(locale)});update jobs set status='running',run_after='2099-01-01',started_at=now() where post_id=${quote(post)} and kind='analyze';update posts set status='processing',active_job_id=(select id from jobs where post_id=${quote(post)} and kind='analyze')where id=${quote(post)};commit;`);
   }
   const actualJob=JSON.parse(sql(`select row_to_json(j)from jobs j where post_id=${quote(post)} and kind='analyze';`));
   await traceContext.run({postId:post,jobId:actualJob.id,deadlineAt:Date.now()+30000,traceRows:[]},async()=>{const named=await analyzePost(admin,post,'',actualJob.id);assert.equal(named.captionOnly[0].name,'cooked rice');assert.equal(named.captionOnly[0].name_ja,locale==='ja'?'精白米':undefined);await persistAnalysis(admin,named,undefined,actualJob.id);});
   const rows=checked(await admin.from('current_post_items').select('id,name,portion_grams,item_nutrition(*)').eq('post_id',post));assert.equal(rows.length,1);const nutrition=Array.isArray(rows[0].item_nutrition)?rows[0].item_nutrition[0]:rows[0].item_nutrition;
   assert.equal(rows[0].name,'cooked rice');assert.equal(Number(rows[0].portion_grams),150);assert.equal(nutrition.source_ref,locale==='ja'?'mext:01088':'99001221');assert.equal(Number(nutrition.calories),locale==='ja'?234:195);assert.equal(nutrition.name_ja,locale==='ja'?'精白米':null);
   for(const viewer of ['en','ja']){
    const messages=JSON.parse(fs.readFileSync('messages/'+viewer+'.json','utf8')),items=[{...rows[0],...nutrition}],energy=locale==='ja'?234:195;
    const html=renderNutritionTable(viewer,messages,items);
    assert.ok(html.includes(String(energy)),'actual aggregate table renders the persisted energy');
    assert.ok(html.includes(messages.card[locale==='ja'?'sourceMext':'sourceUsda']),'actual table renders its source attribution');
    assert.ok(!html.includes('精白米'),'retrieval key never becomes table text');
    const itemHtml=renderToStaticMarkup(React.createElement(NextIntlClientProvider,{locale:viewer,messages,timeZone:'UTC'},React.createElement(ItemRows,{items,onSelect:()=>{},onAdd:()=>{}})));
    assert.ok(itemHtml.includes('cooked rice'),'actual per-food rows keep the English matcher name');
    assert.ok(itemHtml.includes(String(energy)));assert.ok(!itemHtml.includes('精白米'),'retrieval key never becomes item-row text');
   }
   const traces=checked(await admin.from('model_calls').select('kind,request_text,response_text,reference_ref,fdc_id').eq('post_id',post).order('started_at').order('id'));
   assert.equal(traces.filter(row=>row.kind==='spark_identify').length,1,'same single analysis call');
   if(locale==='ja'){assert.ok(traces.some(row=>row.kind==='mext'&&row.reference_ref==='mext:01088'));assert.ok(!traces.some(row=>row.kind==='fdc'),'successful MEXT does not run USDA fallback');}
   else assert.ok(!traces.some(row=>row.kind==='mext'||row.reference_ref?.startsWith('mext:')));
   outcomes.push({nutrition,traces});
  }
  const withoutId=({post_item_id,...value})=>{void post_item_id;return value;};assert.deepEqual(withoutId(outcomes[1].nutrition),withoutId(outcomes[2].nutrition));const traceBytes=rows=>rows.map(row=>JSON.stringify(row)).sort();assert.deepEqual(traceBytes(outcomes[1].traces),traceBytes(outcomes[2].traces),'EN/NULL request/response/source trace bytes unchanged, independent of generated row IDs');
  const response=await originalFetch(new URL('/__calls',model)),calls=await response.json(),identify=calls.filter(row=>row.name==='identify'&&row.inputText?.includes(caption)),mext=calls.filter(row=>row.name==='mext_reference'&&row.caption===caption);
  assert.deepEqual(identify.map(row=>row.hasNameJa),[true,false,false]);assert.equal(mext.length,1);assert.equal(mext[0].matcherName,'cooked rice');assert.equal(mext[0].selected,'01088');
 }finally{
  globalThis.fetch=originalFetch;await mode(null);
  for(const id of posts){const objects=await listFixtureObjects(admin.storage.from('media'),owner+'/'+id);if(objects.length)checked(await admin.storage.from('media').remove(objects));}
  if(posts.length){checked(await admin.from('saved_meals').delete().in('source_post_id',posts));checked(await admin.from('jobs').delete().in('post_id',posts));checked(await admin.from('posts').delete().in('id',posts));}
  checked(await admin.from('fdc_cache').delete().eq('query',key));if(prior.length)checked(await admin.from('fdc_cache').upsert(prior,{onConflict:'query'}));
  if(setup)sql(`delete from profiles where id=${quote(owner)};delete from auth.users where id=${quote(owner)};`);
 }
});
