import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {planRecompute,mutationSql,snapshotExpression,countPageSql,pageReceipt} from '../../scripts/drink-recompute/service.ts';

test('operator applies and restores actual rows atomically, refusing stale plans and leaving protected rows and jobs unchanged', {timeout:45000},()=>{
 const connection=process.env.TEST_SQL_DATABASE_URL;
 assert.equal(process.env.MFA_TEST_DISPOSABLE,'1');
 assert.ok(connection,'Disposable SQL connection is required');
 assert.ok(['127.0.0.1','localhost','[::1]'].includes(new URL(connection).hostname));
 const sql=body=>execFileSync('/usr/pgsql-17/bin/psql',['-XqAt','-v','ON_ERROR_STOP=1',connection],{input:body,encoding:'utf8',timeout:15000,stdio:['pipe','pipe','pipe']}).trim();
 const quote=value=>"'"+JSON.stringify(value).replaceAll("'","''")+"'::jsonb";
 const oldJob=randomUUID();
 const owner=randomUUID(),post=randomUUID(),secondPost=randomUUID(),ids=[randomUUID(),randomUUID(),randomUUID()];
 const ref=String(990000000+Math.floor(Math.random()*10000000));
 const key='fdc-detail-v2:'+ref;
 const cache={kind:'fdc-detail-v2',fdcId:Number(ref),declaredPortionFormat:2,payload:{fdcId:Number(ref),description:'Operator cola fixture',dataType:'SR Legacy',foodCategory:'Soft drinks',nutrients:[[1008,'Energy','KCAL',42],[1057,'Caffeine','MG',0]],declaredPortions:[{unit:'ml',amount:100,gramWeight:104,description:'100 ml'}]}};
 const snapshot=()=>JSON.parse(sql(`select ${snapshotExpression()} from public.posts p where p.id='${post}';`));
 const jobs=()=>JSON.parse(sql(`select coalesce(jsonb_agg(to_jsonb(j) order by j.id),'[]') from public.jobs j where post_id='${post}';`));
 try{
  sql(`begin;set local statement_timeout='5s';
   insert into auth.users(id)values('${owner}');
   insert into public.profiles(id,handle)values('${owner}','operator-${owner}');
   insert into public.posts(id,user_id,status,eaten_at,render_time_zone)values('${post}','${owner}','ready','2026-12-01T12:00:00Z','UTC'),('${secondPost}','${owner}','ready','2026-12-01T12:00:00Z','UTC');
   insert into public.fdc_cache(query,response)values('${key}',${quote(cache)});
   insert into public.post_items(id,post_id,name,portion_grams,portion_text,source)values
    ('${ids[0]}','${post}','Cola',330,'330 ml','model'),
    ('${ids[1]}','${post}','Cola',330,'330 ml','user'),
    ('${ids[2]}','${post}','Cola',330,'330 g','model');
   insert into public.item_nutrition(post_item_id,calories,micronutrients,source_ref,food_category,record_description,record_data_type)
    select id,138.6,'[{"nutrientId":1057,"nutrientName":"Caffeine","unitName":"MG","value":0,"basis":"portion"}]','${ref}','Soft drinks','Operator cola fixture','SR Legacy' from public.post_items where post_id='${post}';
   insert into public.intake_logs(user_id,post_id,post_item_id,source,kind,amount,ml,label,logged_at)
    select '${owner}','${post}',id,'item','water',330,330,'Cola','2026-12-01T12:00:00Z' from public.post_items where post_id='${post}';
   commit;`);
  sql(`insert into public.jobs(id,post_id,kind,status,run_after)values('${oldJob}','${post}','analyze','queued','2000-01-01');`);
  assert.equal(sql(`select (public.claim_post_job('2001-01-01',true)).id;`),oldJob);
  sql(`select public.mark_post_ready('${post}','${oldJob}');update public.jobs set status='finished',finished_at=now(),error=null where id='${oldJob}';`);
  const before=snapshot(),beforeJobs=jobs(),plan=planRecompute([before]);
  assert.equal(before.post.active_job_id,oldJob);assert.equal(before.activeJob.status,'finished');assert.equal(before.post.pending_items,null);

  assert.equal(plan.meals.length,1);
  assert.deepEqual(plan.meals[0].changes.map(c=>c.id),[ids[0]]);
  assert.equal(plan.excluded.mass_only,1);
  assert.equal(plan.excluded.protected_item,1);
  const pageIds=JSON.parse(sql(`select coalesce(jsonb_agg(id order by id),'[]') from public.posts where status='ready' and deleted_at is null;`));
  assert.ok(pageIds.length>=2&&pageIds.length<100,'Disposable page population stays bounded');
  const seen=[];let cursor=null,terminal=false;
  for(let pageNo=0;pageNo<101;pageNo++){
   const observed=JSON.parse(sql(countPageSql(cursor,1)));const page=pageReceipt(observed.meals,cursor,1);
   seen.push(...observed.meals.map(m=>m.post.id));
   if(page.complete){terminal=true;break;}cursor=page.nextCursor;
  }
  assert.equal(terminal,true);assert.deepEqual(seen,pageIds,'Actual SQL keyset pages cover every ready ID once, including terminal empty page');
  const resumed=JSON.parse(sql(countPageSql(pageIds[0],1)));
  assert.deepEqual(resumed.meals.map(m=>m.post.id),pageIds.slice(1,2),'Actual SQL resumes strictly after cursor');
  const applied=JSON.parse(sql(mutationSql(plan)));
  assert.equal(applied.meals.length,1);
  const after=snapshot();
  assert.throws(()=>sql(mutationSql(plan)),error=>String(error.stderr).includes('SNAPSHOT_CONFLICT'));
  assert.deepEqual(snapshot(),after,'A later stale page refusal leaves the earlier committed page intact');
  const changed=after.items.find(r=>r.item.id===ids[0]);
  assert.equal(Number(changed.item.portion_grams),343.2);
  assert.equal(Number(changed.nutrition.calories),144.144);
  for(const id of ids.slice(1))assert.deepEqual(after.items.find(r=>r.item.id===id),before.items.find(r=>r.item.id===id));
  assert.deepEqual(after.post,before.post);
  assert.deepEqual(after.intake,before.intake);
  assert.deepEqual(jobs(),beforeJobs,'No asynchronous recompute work may survive commit');
  assert.equal(applied.daysBefore.length,1);
  assert.equal(applied.daysAfter.length,1);
  const dayBefore=applied.daysBefore[0],dayAfter=applied.daysAfter[0];
  assert.equal(Number(dayBefore.storedNutrition.calories.knownSum),415.8);
  assert.equal(Number(dayAfter.storedNutrition.calories.knownSum),421.344);
  assert.deepEqual(dayAfter.intake,dayBefore.intake);
  const restored=JSON.parse(sql(mutationSql(plan,true)));
  assert.equal(restored.meals.length,1);
  assert.deepEqual(snapshot(),before,'Guarded restore must recover the full original snapshot');
  assert.deepEqual(jobs(),beforeJobs);
  sql(`update public.post_items set portion_grams=331 where id='${ids[0]}';`);
  const concurrent=snapshot();
  assert.throws(()=>sql(mutationSql(plan)),error=>String(error.stderr).includes('SNAPSHOT_CONFLICT'));
  assert.deepEqual(snapshot(),concurrent,'Refused publication must preserve concurrent user state');
  assert.deepEqual(jobs(),beforeJobs);
  sql(`update public.post_items set portion_grams=330 where id='${ids[0]}';`);
  const lateJob=randomUUID();sql(`insert into public.jobs(id,post_id,kind,status)values('${lateJob}','${post}','recompute','queued');`);
  assert.throws(()=>sql(mutationSql(plan)),error=>String(error.stderr).includes('ACTIVE_WORK'));
  assert.deepEqual(snapshot(),before,'Work arriving after snapshot refuses before pointer handoff');
  sql(`delete from public.jobs where id='${lateJob}';update public.jobs set error='concurrent metadata' where id='${oldJob}';`);
  assert.throws(()=>sql(mutationSql(plan)),error=>String(error.stderr).includes('SNAPSHOT_CONFLICT'));
  sql(`update public.jobs set error=null where id='${oldJob}';`);
  // Simulate the old pooled-session leak; new code may drop only its own pg_temp table.
  sql(`create temporary table recompute_days_before as select 1;`+mutationSql(plan)+mutationSql(plan,true));
  assert.deepEqual(snapshot(),before,'Sequential apply/restore on one reused backend drops all transaction temp tables');
 }finally{
  sql(`begin;delete from public.posts where id in('${post}','${secondPost}');delete from public.profiles where id='${owner}';delete from auth.users where id='${owner}';delete from public.fdc_cache where query='${key}';commit;`);
 }
});
