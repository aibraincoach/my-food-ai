import test from'node:test';import assert from'node:assert/strict';import fs from'node:fs';import{spawnSync}from'node:child_process';
import{writerPlan,repairCopyPlan,savedSerializationPlan,hiddenNameBaseFunctions}from'../../scripts/lib/hidden-name-writers.mjs';
import{leftoversCompositionPlan}from'../../scripts/lib/leftovers-snapshot-composition.mjs';
function sql(input){const url=process.env.TEST_SQL_DATABASE_URL;assert.equal(process.env.MFA_TEST_DISPOSABLE,'1');assert.ok(url&&['127.0.0.1','localhost','[::1]'].includes(new URL(url).hostname));const r=spawnSync('psql',['-XqAt','--dbname',url,'-v','ON_ERROR_STOP=1'],{input,encoding:'utf8',timeout:15000,env:{PATH:process.env.PATH,PGPASSFILE:'/dev/null',PGCONNECT_TIMEOUT:'5'}});assert.ifError(r.error);assert.equal(r.status,0,r.stderr);return r.stdout.trim();}
test('all17 effective nutrition bodies and saved serializer match guarded installed source',()=>{
 const migrations='supabase/migrations';
 const base=hiddenNameBaseFunctions(migrations);
 const final=new Map(leftoversCompositionPlan(migrations).map(p=>[p.signature,p.afterMd5]));
 // 0144 changes only the structured writer's leftovers snapshot comparison.
 final.set('public.persist_removed_rebuild(uuid,uuid,uuid[],uuid[],uuid[],jsonb,jsonb)','3376d0f6a7625b55951245a59ba461c5');
 for(const p of [...writerPlan(base),repairCopyPlan(base),savedSerializationPlan(base)]){
  assert.equal(sql("select md5(prosrc)from pg_proc where oid='"+p.signature+"'::regprocedure;"),final.get(p.signature)??p.afterMd5,p.signature);
 }
});
test('actual17 writer paths preserve valid/retained keys, clear explicit null, preserve legacy JSON and reject stale-name inheritance',()=>sql(fs.readFileSync(new URL('../fixtures/hidden-japanese-name-writers.sql',import.meta.url),'utf8')));
test('actual rematch keeps distinct hidden keys for duplicate English names, without record/number authority or new legacy rows',async()=>{
 const{randomUUID}=await import('node:crypto');const owner=randomUUID(),post=randomUUID(),ids=[randomUUID(),randomUUID(),randomUUID()],keys=['白米','ご飯',null];
 sql("insert into auth.users(id)values('"+owner+"');insert into profiles(id,handle)values('"+owner+"','bridge-"+owner+"');insert into posts(id,user_id,status,analysis_initialized_at)values('"+post+"','"+owner+"','ready',now());");
 try{
  sql("insert into post_items(id,post_id,name,portion_grams,portion_text,source)values"+ids.map(id=>"('"+id+"','"+post+"','Same food',100,'100 g','model')").join(',')+";insert into item_nutrition(post_item_id,calories,protein_g,carbs_g,fat_g,micronutrients,source_ref,name_ja)values"+ids.map((id,i)=>"('"+id+"',100,1,1,1,'[]','1',"+(keys[i]===null?'null':"'"+keys[i]+"'")+")").join(',')+";");
  const script=fs.readFileSync('scripts/numbers/11-rematch.sql','utf8').replaceAll(":'post'","'"+post+"'");sql(script);
  const rows=JSON.parse(sql("select jsonb_agg(jsonb_build_object('id',i.id,'supersedes',i.supersedes,'hasNutrition',n.post_item_id is not null,'nameJa',n.name_ja,'calories',n.calories,'sourceRef',n.source_ref))from current_post_items i left join item_nutrition n on n.post_item_id=i.id where i.post_id='"+post+"';"));
  assert.equal(rows.length,3);assert.ok(rows.every(r=>!ids.includes(r.id)&&r.supersedes===null));assert.equal(rows.filter(r=>r.hasNutrition).length,2);assert.deepEqual(rows.filter(r=>r.nameJa!==null).map(r=>r.nameJa).sort(),['ご飯','白米'].sort());assert.ok(rows.every(r=>r.calories===null&&r.sourceRef===null));
  assert.equal(sql("select count(*)from item_nutrition where post_item_id in("+ids.map(id=>"'"+id+"'").join(',')+")and calories=100;"),'3');
  assert.equal(sql("select count(*)from jobs where post_id='"+post+"'and kind='recompute'and status='queued'and payload->>'operator'='rematch';"),'1');
 }finally{sql("delete from posts where id='"+post+"';delete from profiles where id='"+owner+"';delete from auth.users where id='"+owner+"';");}
});
