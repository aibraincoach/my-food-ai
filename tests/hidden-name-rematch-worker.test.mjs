// Real disposable SQL + local Supabase HTTP + actual worker/persistence gate.
// Authored only: root runs this after the owned built-app/stack startup gate.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {execFileSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {createClient} from '@supabase/supabase-js';
import recomputeModule from '../src/lib/worker/jobs/recompute.ts';
import {traceContext} from '../src/lib/trace/context.ts';
// tsx exposes this TypeScript default through CJS interop in the native runner.
const recompute=typeof recomputeModule==='function'?recomputeModule:recomputeModule.default;
assert.equal(typeof recompute,'function','Load the actual recompute handler before any fixture mutation');

for(const gtin of ['00016000275683',null])test('actual SQL rematch → worker → persisted package120kcal/key, GTIN='+gtin,{timeout:20000},async()=>{
 const connection=process.env.TEST_SQL_DATABASE_URL,url=process.env.NEXT_PUBLIC_SUPABASE_URL;
 assert.equal(process.env.MFA_TEST_DISPOSABLE,'1');
 for(const value of [connection,url])assert.ok(value&&['127.0.0.1','localhost','[::1]'].includes(new URL(value).hostname),'Owned disposable local SQL/HTTP stack required');
 assert.ok(process.env.SUPABASE_SECRET_KEY);
 const sql=body=>execFileSync('psql',['-XqAt','--dbname',connection,'-v','ON_ERROR_STOP=1'],{input:body,encoding:'utf8',timeout:5000,env:{PATH:process.env.PATH,PGPASSFILE:'/dev/null',PGCONNECT_TIMEOUT:'2',PGOPTIONS:'-c statement_timeout=3000 -c lock_timeout=1000'}}).trim();
 const quote=value=>"'"+String(value).replaceAll("'","''")+"'";
 const admin=createClient(url,process.env.SUPABASE_SECRET_KEY,{auth:{persistSession:false,autoRefreshToken:false}}),owner=randomUUID(),operation=randomUUID();
 const facts={calories:120,protein_g:5,carbs_g:10,fat_g:3,fibre_g:4,sugar_g:2,sodium_mg:30,micronutrients:[{nutrientId:1057,nutrientName:'Caffeine',unitName:'MG',value:0,basis:'portion'}],source_ref:gtin?'label:fixture':'user:manual',record_description:null,record_data_type:null,resolution:null,name_ja:'白飯',...(gtin?{gtin}:{})};
 let post;const originalFetch=globalThis.fetch;let supplierCalls=0;
 try{
  sql(`insert into auth.users(id)values(${quote(owner)});insert into profiles(id,handle)values(${quote(owner)},${quote('rematch-'+owner)});`);
  const args={p_operation_id:operation,p_user_id:owner,p_request_key:'a'.repeat(64),p_eaten_at:new Date().toISOString(),p_name:'Packaged rice',p_grams:100,p_nutrition:facts,p_render_zone:'UTC'};
  post=sql(`select public.publish_authored_post('food',${quote(JSON.stringify(args))}::jsonb,'ja')#>>'{}';`);
  const before=JSON.parse(sql(`select to_jsonb(n)-'post_item_id' from current_post_items i join item_nutrition n on n.post_item_id=i.id where i.post_id=${quote(post)};`));
  const old=sql(`select id from current_post_items where post_id=${quote(post)};`);
  sql(fs.readFileSync('scripts/numbers/11-rematch.sql','utf8').replaceAll(":'post'",quote(post)));
  const replacement=JSON.parse(sql(`select jsonb_build_object('id',i.id,'gtin',i.gtin,'supersedes',i.supersedes,'nutrition',to_jsonb(n)) from current_post_items i join item_nutrition n on n.post_item_id=i.id where i.post_id=${quote(post)};`));
  assert.notEqual(replacement.id,old);assert.equal(replacement.supersedes,old);assert.equal(replacement.gtin,gtin);assert.equal(replacement.nutrition.name_ja,'白飯');assert.equal(replacement.nutrition.calories,null,'bridge carries metadata only');assert.equal(replacement.nutrition.source_ref,null);
  const job=JSON.parse(sql(`with picked as(update jobs set status='running',started_at=now() where post_id=${quote(post)} and kind='recompute' and status='queued' returning *) select row_to_json(picked) from picked;`));
  sql(`update posts set status='processing',active_job_id=${quote(job.id)} where id=${quote(post)};`);
  globalThis.fetch=(input,init)=>{const target=new URL(typeof input==='string'||input instanceof URL?input:input.url);if(target.origin===new URL(url).origin||target.protocol==='data:')return originalFetch(input,init);supplierCalls++;throw Error('Pinned rematch must not contact a nutrition/model provider');};
  // Leave the real 15s persistence reserve plus 15s for nutrition work.
  // The independent test timeout remains 20s and external providers stay forbidden.
  await traceContext.run({postId:post,jobId:job.id,deadlineAt:Date.now()+30000},()=>recompute(admin,job));
  const current=JSON.parse(sql(`select jsonb_build_object('id',i.id,'name',i.name,'gtin',i.gtin,'supersedes',i.supersedes,'grams',i.portion_grams,'nutrition',to_jsonb(n)-'post_item_id') from current_post_items i join item_nutrition n on n.post_item_id=i.id where i.post_id=${quote(post)};`));
  assert.equal(current.id,replacement.id);assert.equal(current.name,'Packaged rice');assert.equal(current.gtin,gtin);assert.equal(current.supersedes,old);assert.equal(current.grams,100);
  const after=current.nutrition;
  assert.deepEqual(after,before,'all nutrition, source, resolution, package metadata and hidden key preserved');assert.equal(after.calories,120);assert.equal(after.name_ja,'白飯');assert.equal(supplierCalls,0,'no fresh supplier/model selection');
  assert.equal(sql(`select calories from item_nutrition where post_item_id=${quote(old)};`),'120','historical facts remain immutable');
 }finally{globalThis.fetch=originalFetch;if(post)sql(`delete from posts where id=${quote(post)};`);sql(`delete from profiles where id=${quote(owner)};delete from auth.users where id=${quote(owner)};`);}
});
