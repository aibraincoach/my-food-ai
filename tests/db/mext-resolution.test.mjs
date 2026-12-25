// Local real PostgREST + PostgreSQL + scripted model transport; no providers.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {createAdminClient} from '../../src/lib/supabase/admin.ts';
import {importRows,importSql} from '../../scripts/lib/mext-import.mjs';
import {resolveFoodMatchDetailed} from '../../src/lib/fdc/match.ts';
import {foodRef,scaleNutrition} from '../../src/lib/fdc/nutrients.ts';
import {resolvePortionNutrition,storedNutrition} from '../../src/lib/nutrition/portion.ts';
import {traceContext} from '../../src/lib/trace/context.ts';
const dbUrl=process.env.TEST_SQL_DATABASE_URL;
function sql(input){assert.equal(process.env.MFA_TEST_DISPOSABLE,'1');assert.ok(['127.0.0.1','localhost'].includes(new URL(dbUrl).hostname));const r=spawnSync('psql',['-XqAt','--dbname',dbUrl,'-v','ON_ERROR_STOP=1'],{input,encoding:'utf8',timeout:15000});assert.ifError(r.error);assert.equal(r.status,0,r.stderr);return r.stdout.trim();}
test('a Japanese name finds the record in the real table, and an edited amount keeps its numbers and marks', {timeout:30000},async()=>{
 assert.equal(process.env.MFA_TEST_DISPOSABLE,'1');
 for(const name of ['NEXT_PUBLIC_SUPABASE_URL','MODEL_API_BASE_URL','TEST_FDC_FIXTURE_URL'])assert.ok(['localhost','127.0.0.1'].includes(new URL(process.env[name]).hostname));
 const imported=importRows(JSON.parse(readFileSync(new URL('../fixtures/mext-source-sample.json',import.meta.url),'utf8')),JSON.parse(readFileSync(new URL('../../scripts/mext-sources.json',import.meta.url),'utf8')));
 assert.equal(sql('select count(*) from jp_foods'),'0','test needs an empty disposable reference table');
 sql(importSql(imported));
 const admin=createAdminClient(),postId=randomUUID(),itemId=randomUUID();
 try{
  const user=await admin.from('profiles').select('id').order('id').limit(1).single();assert.ifError(user.error);
  assert.ifError((await admin.from('posts').insert({id:postId,user_id:user.data.id,status:'ready',render_time_zone:'Asia/Tokyo'})).error);
  await traceContext.run({postId},async()=>{
   const result=await resolveFoodMatchDetailed(admin,'cooked rice','',AbortSignal.timeout(15000),{japaneseName:'精白米'});
   assert.equal(foodRef(result.food),'mext:01088');
   const n=scaleNutrition(result.food,150,result.unavailable);assert.equal(n.calories,234);assert.equal(n.sourceRef,'mext:01088');
   assert.ifError((await admin.from('post_items').insert({id:itemId,post_id:postId,name:'cooked rice',portion_grams:150,source:'model'})).error);
   assert.ifError((await admin.from('item_nutrition').insert({...storedNutrition(n,itemId),resolution:result.resolution})).error);
   const resized=await resolvePortionNutrition(admin,postId,itemId,'cooked rice',250);
   assert.equal(resized.calories,390);assert.equal(resized.source_ref,'mext:01088');
   const marker=resized.micronutrients.find(n=>n.nutrientId===1109);assert.equal(marker.marker,'trace');assert.equal(marker.value,null);
   const traces=await admin.from('model_calls').select('fdc_id,reference_ref,error').eq('post_id',postId).eq('kind','fdc').like('request_text','%"event":"food_resolution"%');assert.ifError(traces.error);
   assert.deepEqual(traces.data,[{fdc_id:null,reference_ref:'mext:01088',error:null}]);
   // The stored numbers are rescaled, so a record that is gone matters only when there were no numbers yet.
   sql("delete from jp_foods where food_number='01088'");
   assert.equal((await resolvePortionNutrition(admin,postId,itemId,'cooked rice',100)).calories,156);
   assert.ifError((await admin.from('item_nutrition').update({calories:null,protein_g:null,carbs_g:null,fat_g:null,fibre_g:null,sugar_g:null,sodium_mg:null,micronutrients:[]}).eq('post_item_id',itemId)).error);
   await assert.rejects(resolvePortionNutrition(admin,postId,itemId,'cooked rice',250),/reference is missing/);
  });
 }finally{
  assert.ifError((await admin.from('posts').delete().eq('id',postId)).error);
  sql('delete from jp_foods');
 }
});
