import test from 'node:test';import assert from 'node:assert/strict';import{randomUUID}from'node:crypto';import{execFileSync}from'node:child_process';
import{snapshotSql,assessmentSql,buildRepairs,projectedSnapshot,mutationSql,report}from'../../scripts/numbers/recheck/service.ts';
test('all-account and saved rule audit publishes/restores justified rows, retaining protected authority and refusing drift',{timeout:45000},()=>{
 const connection=process.env.TEST_SQL_DATABASE_URL;assert.equal(process.env.MFA_TEST_DISPOSABLE,'1');assert.ok(connection);assert.ok(['127.0.0.1','localhost','[::1]'].includes(new URL(connection).hostname));
 const sql=body=>execFileSync('psql',['-XqAt','-v','ON_ERROR_STOP=1',connection],{input:body,encoding:'utf8',timeout:15000,stdio:['pipe','pipe','pipe']}).trim();
 const users=[randomUUID(),randomUUID()],posts=[randomUUID(),randomUUID()],items=[randomUUID(),randomUUID()];
 const ref=String(990000000+Math.floor(Math.random()*10000000)),key='fdc-detail-v2:'+ref;
 const cache={kind:'fdc-detail-v2',fdcId:Number(ref),payload:{fdcId:Number(ref),description:'Rice operator fixture',dataType:'SR Legacy',foodCategory:'cereals',nutrients:[[1008,'Energy','KCAL',130],[1003,'Protein','G',2],[1005,'Carbs','G',28],[1004,'Fat','G',1]]}};
 const literal=v=>"'"+JSON.stringify(v).replaceAll("'","''")+"'::jsonb";
 const snapshot=()=>{const s=JSON.parse(sql(snapshotSql));s.posts=s.posts.filter(p=>posts.includes(p.post.id));s.saved=s.saved.filter(r=>users.includes(r.user_id));s.counts={posts:s.posts.length,saved:s.saved.length};return s;};
 const assess=s=>JSON.parse(sql(assessmentSql(s)));
 try{
  sql(`begin;insert into auth.users(id)values('${users[0]}'),('${users[1]}');insert into public.profiles(id,handle)values('${users[0]}','recheck-${users[0].slice(0,8)}'),('${users[1]}','recheck-${users[1].slice(0,8)}');
  insert into public.posts(id,user_id,status,eaten_at,render_time_zone)values('${posts[0]}','${users[0]}','ready','2026-12-01T12:00:00Z','UTC'),('${posts[1]}','${users[1]}','ready','2026-12-01T12:00:00Z','UTC');
  insert into public.post_items(id,post_id,name,portion_grams,portion_text,source)values('${items[0]}','${posts[0]}','Rice',100,'100 g','model'),('${items[1]}','${posts[1]}','Rice',100,'100 g','user');
  insert into public.item_nutrition(post_item_id,calories,protein_g,carbs_g,fat_g,fibre_g,sugar_g,sodium_mg,micronutrients,source_ref,food_category,record_description,record_data_type)select id,-1,2,28,1,0,0,0,'[]','${ref}','cereals','Rice operator fixture','SR Legacy'from public.post_items where id in('${items[0]}','${items[1]}');
  insert into public.fdc_cache(query,response)values('${key}',${literal(cache)});
  select set_config('request.jwt.claims','{"sub":"${users[0]}","role":"authenticated"}',true);select public.save_meal_from_post('${posts[0]}','Rice saved fixture');commit;`);
  const before=snapshot(),assessment=assess(before);assert.equal(before.posts.length,2);assert.equal(before.saved.length,1);
  const repairs=buildRepairs(before,assessment);assert.equal(repairs.length,1);assert.equal(repairs[0].refreshSaved,true);
  const projected=projectedSnapshot(before,repairs),expected=assess(projected);assert.ok(!expected.flags.some(f=>f.entity==='meal:'+posts[0]||f.entity==='saved:'+before.saved[0].id));
  const readback=JSON.parse(sql(mutationSql(repairs)));assert.equal(readback.length,1);
  const after=snapshot();assert.deepEqual(after.posts.find(p=>p.post.id===posts[1]),before.posts.find(p=>p.post.id===posts[1]));
  assert.equal(after.saved[0].items[0].nutrition.calories,130);assert.ok(after.posts.every(p=>p.jobs.length===0));
  const finalAssessment=assess(after),counts=report(before,assessment,finalAssessment,['meal:'+posts[0],'saved:'+before.saved[0].id]);assert.equal(counts.checked,3);assert.equal(counts.failed,3);assert.equal(counts.fixed,2);assert.equal(counts.cannotTell,1);assert.equal(counts.modelCalls,0);
  sql(mutationSql(repairs,true));assert.deepEqual(snapshot(),before);
  sql(`update public.post_items set portion_grams=101 where id='${items[0]}';`);const concurrent=snapshot();assert.throws(()=>sql(mutationSql(repairs)),e=>String(e.stderr).includes('SNAPSHOT_CONFLICT'));assert.deepEqual(snapshot(),concurrent);
  // Exercise actual PostgreSQL NULL truth under the unchanged b/e predicates.
  const nullable=structuredClone(before);nullable.saved=[];nullable.posts[0].items[0].item.name='Wine';nullable.posts[0].items[0].nutrition={...nullable.posts[0].items[0].nutrition,calories:null,protein_g:0,carbs_g:0,fat_g:0,food_category:'wine'};let flags=assess(nullable).flags.filter(f=>f.entity==='meal:'+posts[0]);assert.ok(!flags.some(f=>f.rule==='b'));
  nullable.posts[0].items[0].item.portion_grams=null;nullable.posts[0].items[0].item.portion_text=null;nullable.posts[0].items[0].nutrition.calories=100;flags=assess(nullable).flags.filter(f=>f.entity==='meal:'+posts[0]);assert.ok(!flags.some(f=>f.rule==='e'));
 }finally{sql(`begin;delete from public.posts where id in('${posts[0]}','${posts[1]}');delete from public.saved_meals where user_id in('${users[0]}','${users[1]}');delete from public.profiles where id in('${users[0]}','${users[1]}');delete from auth.users where id in('${users[0]}','${users[1]}');delete from public.fdc_cache where query='${key}';commit;`);}
});

test('beverage upsert preserves identities and timestamps through saved refresh/restore and refuses concurrent link changes',{timeout:45000},()=>{
 const connection=process.env.TEST_SQL_DATABASE_URL;assert.equal(process.env.MFA_TEST_DISPOSABLE,'1');assert.ok(connection);assert.ok(['127.0.0.1','localhost','[::1]'].includes(new URL(connection).hostname));
 const sql=body=>execFileSync('psql',['-XqAt','-v','ON_ERROR_STOP=1',connection],{input:body,encoding:'utf8',timeout:15000,stdio:['pipe','pipe','pipe']}).trim();
 const user=randomUUID(),post=randomUUID(),item=randomUUID(),link=randomUUID(),ref=String(990000000+Math.floor(Math.random()*10000000)),key='fdc-detail-v2:'+ref;
 const cache={kind:'fdc-detail-v2',fdcId:Number(ref),payload:{fdcId:Number(ref),description:'Coffee fixture',dataType:'SR Legacy',foodCategory:'beverages',nutrients:[[1008,'Energy','KCAL',10],[1003,'Protein','G',0],[1005,'Carbs','G',0],[1004,'Fat','G',0],[1057,'Caffeine','MG',20]]}};
 const literal=v=>"'"+JSON.stringify(v).replaceAll("'","''")+"'::jsonb";
 const snapshot=()=>{const s=JSON.parse(sql(snapshotSql));s.posts=s.posts.filter(p=>p.post.id===post);s.saved=s.saved.filter(r=>r.user_id===user);s.counts={posts:s.posts.length,saved:s.saved.length};return s;};
 const assess=s=>JSON.parse(sql(assessmentSql(s)));
 try{
  sql(`begin;insert into auth.users(id)values('${user}');insert into public.profiles(id,handle)values('${user}','beverage-${user.slice(0,8)}');
  insert into public.posts(id,user_id,status,eaten_at,render_time_zone)values('${post}','${user}','ready','2026-12-01T12:00:00Z','UTC');
  insert into public.post_items(id,post_id,name,portion_grams,portion_text,source)values('${item}','${post}','Coffee',100,'100 ml','model');
  insert into public.item_nutrition(post_item_id,calories,protein_g,carbs_g,fat_g,fibre_g,sugar_g,sodium_mg,micronutrients,source_ref,food_category,record_description,record_data_type)values('${item}',-1,0,0,0,0,0,0,'[{"nutrientId":1057,"value":10,"basis":"portion"}]','${ref}','beverages','Coffee fixture','SR Legacy');
  insert into public.intake_logs(id,user_id,post_id,post_item_id,source,kind,amount,ml,label,logged_at)values('${link}','${user}','${post}','${item}','item','caffeine',10,100,'Coffee','2026-12-01T12:00:00Z');
  insert into public.fdc_cache(query,response)values('${key}',${literal(cache)});select set_config('request.jwt.claims','{"sub":"${user}","role":"authenticated"}',true);select public.save_meal_from_post('${post}','Coffee saved fixture');commit;`);
  const before=snapshot(),repairs=buildRepairs(before,assess(before));assert.equal(repairs.length,1);assert.equal(repairs[0].refreshSaved,true);
  const expected=projectedSnapshot(before,repairs);assert.ok(!assess(expected).flags.length);
  sql(mutationSql(repairs));const after=snapshot();assert.deepEqual(after,expected);
  assert.deepEqual(after.posts[0].intake[0],{...before.posts[0].intake[0],amount:20},'Only caffeine amount changes; id/created_at/logged_at and ownership remain exact');
  assert.deepEqual(after.saved[0],{...before.saved[0],items:expected.saved[0].items,drinks:[{...before.saved[0].drinks[0],amount:20}]},'Saved id/created_at/last_logged_at/name stay exact');
  assert.ok(after.posts[0].jobs.length===0);
  sql(mutationSql(repairs,true));assert.deepEqual(snapshot(),before,'Beverage and saved full snapshots restore exactly');
  sql(`update public.intake_logs set amount=11 where id='${link}';`);const concurrent=snapshot();assert.throws(()=>sql(mutationSql(repairs)),e=>String(e.stderr).includes('SNAPSHOT_CONFLICT'));assert.deepEqual(snapshot(),concurrent);
  sql(`update public.intake_logs set amount=10 where id='${link}';update public.saved_meals set name='Concurrent rename' where user_id='${user}' and source_post_id='${post}';`);const renamed=snapshot();assert.throws(()=>sql(mutationSql(repairs)),e=>String(e.stderr).includes('SNAPSHOT_CONFLICT'));assert.deepEqual(snapshot(),renamed);assert.ok(renamed.posts[0].jobs.length===0);
 }finally{sql(`begin;delete from public.posts where id='${post}';delete from public.saved_meals where user_id='${user}';delete from public.profiles where id='${user}';delete from auth.users where id='${user}';delete from public.fdc_cache where query='${key}';commit;`);}
});
