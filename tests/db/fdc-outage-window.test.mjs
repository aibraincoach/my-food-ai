// SUPABASE_DB_URL=<isolated migrated database> node --test tests/db/fdc-outage-window.test.mjs
// #1906 reopened (Dec 20 2026): the outage state row, the five-minute probe
// claim, staggered release, one-time recovery of outage-failed meals and the
// probe wake in next_worker_wake, against the real SQL functions.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import { createRequire } from 'node:module';
import { createClient } from '@supabase/supabase-js';
import webpush from 'web-push';
import { startFakeMeta } from '../fake-meta/server.mjs';

function sql(input) {
  assert.ok(process.env.SUPABASE_DB_URL, 'SUPABASE_DB_URL is required');
  const run = spawnSync('psql', ['-X', '-qAt', '--dbname', process.env.SUPABASE_DB_URL, '-v', 'ON_ERROR_STOP=1'], { input, encoding: 'utf8', timeout: 15000 });
  assert.ifError(run.error);
  assert.equal(run.status, 0, run.stderr);
  return run.stdout.trim();
}

test('outage state, probe throttle, staggered release, one-time recovery and probe wake', () => {
  const out = sql(`
  begin;
  set local lock_timeout='5s';set local statement_timeout='20s';
  do $test$ <<blk>> declare changed boolean; probe boolean; released int; recovered int; wake timestamptz;
   owner_id uuid:=gen_random_uuid(); post_id uuid; job_id uuid; other_post uuid; other_job uuid; deleted_post uuid; deleted_job uuid; old_post uuid; old_job uuid; corrected_post uuid; corrected_job uuid; again_post uuid; again_job uuid; row public.posts; job public.jobs;
  begin
   -- The state row exists once; service-only (no anon/authenticated grant).
   if (select count(*) from public.fdc_outage_state where id) <> 1 then raise exception 'state row missing'; end if;
   if has_table_privilege('authenticated','public.fdc_outage_state','select') then raise exception 'state exposed to authenticated'; end if;
   if has_table_privilege('anon','public.fdc_outage_state','select') then raise exception 'state exposed to anon'; end if;
   if not has_table_privilege('service_role','public.fdc_outage_state','select') then raise exception 'service_role cannot read state'; end if;

   insert into auth.users(id) values(owner_id);
   insert into public.profiles(id,handle) values(owner_id,'fdc-window-'||substr(owner_id::text,1,8));
   update public.worker_lease set expires_at=clock_timestamp()-interval '1 hour' where id=1;

   -- Start and end marks transition once each.
   update public.fdc_outage_state set outage_active=false, outage_started_at=null, outage_ended_at=null, last_probe_at=null, recovered_at=null where id;
   changed:=public.note_fdc_outage_start();
   if changed is not true then raise exception 'start mark did not transition'; end if;
   if public.note_fdc_outage_start() is not false then raise exception 'start mark repeated'; end if;
   if (select outage_started_at from public.fdc_outage_state where id) is null then raise exception 'start time not recorded'; end if;
   changed:=public.note_fdc_outage_end();
   if changed is not true then raise exception 'end mark did not transition'; end if;
   if public.note_fdc_outage_end() is not false then raise exception 'end mark repeated'; end if;
   if (select outage_ended_at from public.fdc_outage_state where id) is null then raise exception 'end time not recorded'; end if;

   -- No probe without waiting outage jobs.
   if public.claim_fdc_outage_probe() is not false then raise exception 'probe claimed with nothing waiting'; end if;

   -- Five waiting outage jobs: one probe per five minutes, release three at a time staggered.
   insert into public.posts(user_id,status,created_at) values(owner_id,'processing','2026-12-20T12:00:00Z') returning id into post_id;
   for i in 1..5 loop
    insert into public.jobs(post_id,kind,status,error,run_after,payload)
     values(post_id,'analyze','queued','fdc: unavailable',clock_timestamp()+interval '60 minutes','{"post_ownership":true,"fdc_first_at":"2026-12-20T12:00:00Z"}');
   end loop;
   -- A deleted meal's queued outage job is not counted, probed, woken or released.
   insert into public.posts(user_id,status,created_at,deleted_at) values(owner_id,'processing','2026-12-20T12:00:00Z',clock_timestamp()) returning id into deleted_post;
   insert into public.jobs(post_id,kind,status,error,run_after,payload)
    values(deleted_post,'analyze','queued','fdc: unavailable',clock_timestamp()+interval '60 minutes','{"post_ownership":true}');
   if public.fdc_outage_waiting_jobs() is distinct from 5 then raise exception 'waiting count wrong'; end if;
   update public.fdc_outage_state set last_probe_at=null where id;
   if public.claim_fdc_outage_probe() is not true then raise exception 'first probe not claimed'; end if;
   if public.claim_fdc_outage_probe() is not false then raise exception 'probe claimed twice within five minutes'; end if;
   update public.fdc_outage_state set last_probe_at=clock_timestamp()-interval '6 minutes' where id;
   if public.claim_fdc_outage_probe() is not true then raise exception 'probe not claimed after five minutes'; end if;

   -- next_worker_wake wakes at the next probe time while outage jobs wait, not only at run_after.
   update public.fdc_outage_state set last_probe_at=clock_timestamp() where id;
   wake:=public.next_worker_wake();
   if wake > clock_timestamp()+interval '5 minutes 5 seconds' or wake < clock_timestamp()+interval '4 minutes 50 seconds' then
    raise exception 'probe wake missing: %',wake;
   end if;

   released:=public.release_fdc_outage_jobs(3,20);
   if released<>3 then raise exception 'release count %',released; end if;
   if (select count(*) from public.jobs j where j.post_id=blk.post_id and j.status='queued' and j.run_after<=clock_timestamp()+interval '2 minutes')<>3 then
    raise exception 'released jobs not staggered into the next minute';
   end if;
   released:=public.release_fdc_outage_jobs(3,20);
   if released<>2 then raise exception 'second release count %',released; end if;
   released:=public.release_fdc_outage_jobs(3,20);
   if released<>0 then raise exception 'released past the waiting set'; end if;

   -- Recovery: only outage-failed, non-deleted, not-since-corrected/reposted posts since 08:26Z, once each.
   insert into public.posts(user_id,status,fail_reason,created_at) values(owner_id,'failed','fdc: search failed with 400.','2026-12-20T08:27:00Z') returning id into post_id;
   insert into public.jobs(post_id,kind,status,attempts,error,created_at,finished_at) values(post_id,'analyze','error',1,'fdc: search failed with 400.','2026-12-20T08:27:00Z','2026-12-20T08:27:30Z') returning id into job_id;
   update public.posts set active_job_id=job_id where id=post_id;

   insert into public.posts(user_id,status,fail_reason,created_at) values(owner_id,'failed','fdc: unavailable','2026-12-20T12:10:00Z') returning id into other_post;
   insert into public.jobs(post_id,kind,status,attempts,error,created_at,finished_at,payload) values(other_post,'analyze','error',2,'fdc: unavailable','2026-12-20T12:10:00Z','2026-12-20T12:10:30Z','{"post_ownership":true}') returning id into other_job;
   update public.posts set active_job_id=other_job where id=other_post;

   -- Excluded: deleted, before the outage start, newer job after the failure, user correction after the failure, non-fdc failure.
   insert into public.posts(user_id,status,fail_reason,created_at,deleted_at) values(owner_id,'failed','fdc: unavailable','2026-12-20T12:00:00Z',clock_timestamp()) returning id into deleted_post;
   insert into public.jobs(post_id,kind,status,error,created_at,finished_at) values(deleted_post,'analyze','error','fdc: unavailable','2026-12-20T12:00:00Z','2026-12-20T12:01:00Z') returning id into deleted_job;
   update public.posts set active_job_id=deleted_job where id=deleted_post;

   insert into public.posts(user_id,status,fail_reason,created_at) values(owner_id,'failed','fdc: search failed with 400.','2026-12-20T02:20:00Z') returning id into old_post;
   insert into public.jobs(post_id,kind,status,error,created_at,finished_at) values(old_post,'analyze','error','fdc: search failed with 400.','2026-12-20T02:20:00Z','2026-12-20T02:21:00Z') returning id into old_job;
   update public.posts set active_job_id=old_job where id=old_post;

   -- An older meal whose correction failed during the outage is recovered: the
   -- failure time, not the post creation time, bounds the outage.
   insert into public.posts(user_id,status,fail_reason,created_at) values(owner_id,'failed','fdc: unavailable','2026-12-20T02:00:00Z') returning id into corrected_post;
   insert into public.jobs(post_id,kind,status,error,created_at,finished_at) values(corrected_post,'correct','error','fdc: unavailable','2026-12-20T09:00:00Z','2026-12-20T09:01:00Z') returning id into corrected_job;
   update public.posts set active_job_id=corrected_job where id=corrected_post;

   insert into public.posts(user_id,status,fail_reason,created_at) values(owner_id,'failed','fdc: unavailable','2026-12-20T09:00:00Z') returning id into again_post;
   insert into public.jobs(post_id,kind,status,error,created_at,finished_at) values(again_post,'analyze','error','fdc: unavailable','2026-12-20T09:00:00Z','2026-12-20T09:01:00Z') returning id into again_job;
   update public.posts set active_job_id=again_job where id=again_post;
   insert into public.jobs(post_id,kind,status,created_at) values(again_post,'correct','finished','2026-12-20T09:05:00Z');

   insert into public.post_comments(post_id,author,body,created_at) values(again_post,'user','actually this was toast','2026-12-20T10:05:00Z');

   recovered:=public.recover_fdc_outage_failed_meals('2026-12-20T08:26:00Z',120);
   if recovered<>3 then raise exception 'recovery selected % posts, expected 3',recovered; end if;
   if (select recovered_at from public.fdc_outage_state where id) is null then raise exception 'recovery marker not recorded in SQL'; end if;

   select * into row from public.posts where id=post_id;
   if row.status<>'processing' or row.fail_reason is distinct from 'fdc: outage waiting' then raise exception 'recovered post state % %',row.status,row.fail_reason; end if;
   select * into job from public.jobs where id=job_id;
   if job.status<>'queued' or job.error is distinct from 'fdc: unavailable' or job.finished_at is not null or job.attempts<>0 then raise exception 'recovered job state % % %',job.status,job.error,job.attempts; end if;
   if (job.payload->>'fdc_recovered')::boolean is not true then raise exception 'recovered marker missing: %',job.payload; end if;
   if job.payload->>'fdc_first_at' is distinct from '2026-12-20T08:27:30Z' then raise exception 'first failure time not stored: %',job.payload; end if;
   if job.run_after < clock_timestamp()+interval '1 minute' then raise exception 'recovered job not scheduled to wait'; end if;

   select * into job from public.jobs where id=other_job;
   if (job.payload->>'fdc_recovered')::boolean is not true or job.status<>'queued' then raise exception 'second outage post not recovered'; end if;
   if (select status from public.posts where id=other_post)<>'processing' then raise exception 'second post not waiting'; end if;

   -- Excluded posts stay failed.
   if (select status from public.posts where id=deleted_post)<>'failed' then raise exception 'deleted post recovered'; end if;
   if (select status from public.posts where id=old_post)<>'failed' then raise exception 'pre-outage post recovered'; end if;
   if (select status from public.posts where id=corrected_post)<>'processing' then raise exception 'older post failed during the outage was not recovered'; end if;
   if (select status from public.posts where id=again_post)<>'failed' then raise exception 'corrected post recovered'; end if;

   -- A second recovery selects none; even a post that failed again with the marker set is skipped.
   if public.recover_fdc_outage_failed_meals('2026-12-20T08:26:00Z',120)<>0 then raise exception 'recovery repeated'; end if;
   update public.jobs set status='error',finished_at=clock_timestamp(),error='fdc: unavailable' where id=job_id;
   update public.posts set status='failed',fail_reason='fdc: unavailable' where id=post_id;
   if public.recover_fdc_outage_failed_meals('2026-12-20T08:26:00Z',120)<>0 then raise exception 'already recovered post recovered twice'; end if;
  end $test$;
  select 'fdc-outage-window: passed';rollback;`);
  assert.match(out, /fdc-outage-window: passed/);
});

test('a recovered meal that reaches ready sends exactly one ready notification', async () => {
  assert.equal(process.env.MFA_TEST_DISPOSABLE, '1', 'disposable stack marker required');
  const endpoint = process.env.NEXT_PUBLIC_SUPABASE_URL, database = process.env.SUPABASE_DB_URL;
  assert.equal(new URL(endpoint).hostname, '127.0.0.1');
  assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(new URL(database).hostname), 'disposable loopback database required');
  const owner = '19060000-0000-4000-8000-000000000001';
  const checked = r => { assert.equal(r.error, null, JSON.stringify(r.error)); return r.data; };
  const answer = name => ({status: 'completed', output: [{type: 'message', content: [{type: 'output_text', text: JSON.stringify({nutrition_label: false, needs_input: null, summary: name, items: [{name, portion_grams: 100, portion_text: '100 g', region_index: null, confidence: 1}]})}]}], usage: {input_tokens: 1, output_tokens: 1}});
  const nutrition = {calories: 210, protein_g: 6, carbs_g: 40, fat_g: 3, fibre_g: 2, sugar_g: 12, sodium_mg: 200, micronutrients: [], source_ref: '123', food_category: 'Baked'};
  const responses = {'spark-identify.json': answer('Barley mushroom pilaf')};
  const fake = await startFakeMeta(responses), oldFetch = globalThis.fetch, oldPush = webpush.sendNotification;
  const envNames = ['MODEL_API_BASE_URL', 'MODEL_API_KEY', 'NEXT_PUBLIC_VAPID_PUBLIC_KEY', 'VAPID_PRIVATE_KEY', 'VAPID_SUBJECT'], previous = envNames.map(name => process.env[name]);
  const pushed = [];
  try {
    process.env.MODEL_API_BASE_URL = fake.baseURL; process.env.MODEL_API_KEY = 'offline';
    for (const name of envNames.slice(2)) process.env[name] = 'fixture';
    globalThis.fetch = (input, ...args) => { const u = new URL(typeof input === 'string' || input instanceof URL ? input : input.url); assert.equal(u.hostname, '127.0.0.1', 'no external network'); return oldFetch(input, ...args); };
    webpush.sendNotification = async (_subscription, payload) => pushed.push(JSON.parse(payload));
    const admin = createClient(endpoint, process.env.SUPABASE_SECRET_KEY, {auth: {persistSession: false}});
    const {analyzePost} = await import('../../src/lib/pipeline/analyze.ts');
    const require = createRequire(import.meta.url), exports = {};
    const render = {renderResultsCard: async (a, id, job) => checked(await a.rpc('mark_post_ready', {p_post_id: id, p_job_id: job ?? null})) === true};
    vm.runInNewContext(ts.transpileModule(fs.readFileSync(new URL('../../src/lib/pipeline/persist.ts', import.meta.url), 'utf8'), {compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022}}).outputText, {exports, console, process, require: name => name === './results-card' ? render : require(name.startsWith('./') ? '../../src/lib/pipeline/' + name.slice(2) : name)});
    sql(`insert into auth.users(id,email)values('${owner}','outage1906-pipeline.invalid');insert into profiles(id,handle)values('${owner}','outage1906_pipeline');insert into push_subscriptions(user_id,endpoint,keys)values('${owner}','https://fcm.googleapis.com/outage1906-fixture','{"p256dh":"${'A'.repeat(87)}","auth":"${'A'.repeat(22)}"}');`);
    const postId = '19060000-0000-4000-8000-000000000010';
    sql(`insert into posts(id,user_id,caption,eaten_at,status,fail_reason,created_at)values('${postId}','${owner}','Barley mushroom pilaf','2026-12-20T14:50:00Z','failed','fdc: search failed with 400.','2026-12-20T14:52:00Z');insert into jobs(post_id,kind,status,attempts,error,created_at,finished_at,payload)values('${postId}','analyze','error',1,'fdc: search failed with 400.','2026-12-20T14:52:00Z','2026-12-20T14:52:30Z','{}');update posts set active_job_id=(select id from jobs where post_id='${postId}') where id='${postId}';`);
    // First tick recovers the failed meal back to waiting once. Another tick in
    // this shared test database may have consumed the one-time marker already.
    sql(`update public.fdc_outage_state set recovered_at=null where id;`);
    const recovered = checked(await admin.rpc('recover_fdc_outage_failed_meals', {p_since: '2026-12-20T08:26:00Z', p_requeue_seconds: 120}));
    assert.equal(recovered, 1);
    const again = checked(await admin.rpc('recover_fdc_outage_failed_meals', {p_since: '2026-12-20T08:26:00Z', p_requeue_seconds: 120}));
    assert.equal(again, 0, 'a second tick selects none');
    const job = checked(await admin.from('jobs').select('id,status,error,payload').eq('post_id', postId).single());
    assert.equal(job.status, 'queued');
    assert.equal(job.error, 'fdc: unavailable');
    assert.equal(job.payload.fdc_recovered, true);
    // The recovered job is claimed and runs through the normal analysis path.
    sql(`update jobs set status='running',started_at=now() where id='${job.id}';`);
    const named = await analyzePost(admin, postId, '', job.id);
    await exports.persistAnalysis(admin, named, [nutrition], job.id);
    const post = checked(await admin.from('posts').select('status').eq('id', postId).single());
    assert.equal(post.status, 'ready');
    const ready = pushed.filter(p => p.title !== 'Your meal needs a reply');
    assert.equal(ready.length, 1, 'exactly one ready notification for the recovered meal');
    assert.equal(ready[0].postId, postId);
    // Another tick after ready recovers nothing and sends nothing.
    assert.equal(checked(await admin.rpc('recover_fdc_outage_failed_meals', {p_since: '2026-12-20T08:26:00Z', p_requeue_seconds: 120})), 0);
    assert.equal(pushed.filter(p => p.title !== 'Your meal needs a reply').length, 1);
  } finally {
    webpush.sendNotification = oldPush; globalThis.fetch = oldFetch;
    envNames.forEach((name, i) => { if (previous[i] === undefined) delete process.env[name]; else process.env[name] = previous[i]; });
    await fake.close();
    sql(`delete from posts where user_id='${owner}';delete from profiles where id='${owner}';delete from auth.users where id='${owner}';`);
    assert.equal(sql(`select count(*)from auth.users where id='${owner}'`), '0');
  }
});

test('recovery also takes a meal whose correct job failed because the outage failed the analysis; the comment is applied after analysis succeeds',()=>{
 const body=`begin;
 do $f$ declare u uuid:=gen_random_uuid(); begin
  insert into auth.users(id) values(u);
  insert into public.profiles(id,handle) values(u,'grp_'||substr(u::text,1,8));
 end $f$;
 do $t$ declare u uuid; rt uuid:=gen_random_uuid(); a uuid:=gen_random_uuid(); c uuid:=gen_random_uuid(); n int; r int; begin
  select id into u from public.profiles where handle like 'grp_%' order by created_at desc limit 1;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',u,'role','authenticated')::text,true);
  -- Analyze failed from the outage, then the person's correction job failed 409
  -- with no finished analysis; the user comment stays pending until recovery.
  insert into public.posts(id,user_id,caption,eaten_at,status,visibility,fail_reason,created_at) values
   (rt,u,'Barley mushroom pilaf','2026-12-20 14:52:30+00','failed','everyone','Initial meal analysis has not completed. Retry the meal analysis first.','2026-12-20 14:52:30+00');
  insert into public.jobs(id,post_id,kind,status,attempts,error,created_at,finished_at,payload) values
   (a,rt,'analyze','error',1,'fdc: search failed with 400.','2026-12-20 14:52:30+00','2026-12-20 14:52:54+00','{"post_ownership":true}'),
   (c,rt,'correct','error',3,'Initial meal analysis has not completed. Retry the meal analysis first.','2026-12-20 14:53:40+00','2026-12-20 14:53:40+00','{"post_ownership":true}');
  update public.posts set active_job_id=c where id=rt;
  insert into public.post_comments(id,post_id,author,body,created_at) values(gen_random_uuid(),rt,'user','Mushroom barley bowl','2026-12-20 14:53:40+00');
  update public.fdc_outage_state set recovered_at=null where id;
  n:=public.recover_fdc_outage_failed_meals('2026-12-20T08:26:00Z',120);
  if n<>1 then raise exception 'outage-failed pilaf meal not selected: %',n; end if;
  if (select status from public.posts where id=rt)<>'processing' or (select fail_reason from public.posts where id=rt) is distinct from 'fdc: outage waiting' then raise exception 'post not waiting'; end if;
  if (select active_job_id from public.posts where id=rt)<>a then raise exception 'analyze job not made active'; end if;
  if (select status from public.jobs where id=a)<>'queued' or (select error from public.jobs where id=a) is distinct from 'fdc: unavailable' then raise exception 'analyze job not requeued'; end if;
  if (select (payload->>'fdc_recovered')::boolean from public.jobs where id=a) is not true then raise exception 'analyze marker missing'; end if;
  -- A second tick selects none.
  if public.recover_fdc_outage_failed_meals('2026-12-20T08:26:00Z',120)<>0 then raise exception 'recovery repeated'; end if;
  -- The correction runs only after the analysis succeeds, however long that took:
  -- the existing analysis_initialized_at trigger queues the correct job once.
  update public.jobs set status='finished',finished_at=clock_timestamp() where id=a;
  update public.posts set status='ready',analysis_initialized_at=now() where id=rt;
  if (select count(*) from public.jobs where post_id=rt and kind='correct' and status='queued')<>1 then raise exception 'pending comment not queued by the analysis trigger'; end if;
 end $t$;
 do $v$ declare u uuid; w uuid:=gen_random_uuid(); a3 uuid:=gen_random_uuid(); c3 uuid:=gen_random_uuid(); n int; begin
  select id into u from public.profiles where handle like 'grp_%' order by created_at desc limit 1;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',u,'role','authenticated')::text,true);
  -- A comment on a new meal waiting through the outage: the meal stays waiting
  -- (no correct job claimed or failed), and the comment is applied once after
  -- the analysis succeeds.
  insert into public.posts(id,user_id,caption,eaten_at,status,visibility,fail_reason,created_at) values
   (w,u,'Soup','2026-12-20 12:30:00+00','processing','everyone','fdc: rate limited','2026-12-20 12:30:00+00');
  insert into public.jobs(id,post_id,kind,status,attempts,error,created_at,finished_at,payload) values
   (a3,w,'analyze','queued',0,'fdc: unavailable','2026-12-20 12:30:00+00',null,'{"post_ownership":true,"fdc_first_at":"2026-12-20T12:30:00Z"}');
  update public.posts set active_job_id=a3 where id=w;
  perform public.append_post_comment(w,u,'no chili');
  if (select status from public.posts where id=w)<>'processing' or (select fail_reason from public.posts where id=w) is distinct from 'fdc: rate limited' then raise exception 'comment moved a waiting meal'; end if;
  if exists (select 1 from public.jobs where post_id=w and kind='correct' and status in ('queued','running','error')) then raise exception 'comment queued a correction while waiting'; end if;
  -- Across outage retries the meal still waits. A comment landing while the
  -- retry job is running (claimed) must also leave it waiting.
  perform public.claim_owned_job(4);
  perform public.append_post_comment(w,u,'and no garlic');
  if exists (select 1 from public.jobs where post_id=w and kind='correct' and status in ('queued','running','error')) then raise exception 'comment during the running retry queued a correction'; end if;
  if (select status from public.posts where id=w)<>'processing' or (select fail_reason from public.posts where id=w) is not null then raise exception 'comment during the running retry changed the post'; end if;
  perform public.requeue_rate_limited_job(a3,clock_timestamp()+interval '2 minutes','fdc: unavailable');
  if (select status from public.posts where id=w)<>'processing' or (select fail_reason from public.posts where id=w) is distinct from 'fdc: outage waiting' then raise exception 'retry moved a waiting meal'; end if;
  -- The analyze job finishes and sets ready; the trigger applies the comment once.
  update public.jobs set status='finished',finished_at=clock_timestamp() where id=a3;
  update public.posts set status='ready',analysis_initialized_at=now() where id=w;
  if (select count(*) from public.jobs where post_id=w and kind='correct' and status='queued')<>1 then raise exception 'waiting meal comment not applied after analysis'; end if;
 end $v$;
 do $x$ declare u uuid; x uuid:=gen_random_uuid(); a4 uuid:=gen_random_uuid(); begin
  select id into u from public.profiles where handle like 'grp_%' order by created_at desc limit 1;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',u,'role','authenticated')::text,true);
  -- Race order A: the analysis finishes first, then the comment arrives; the
  -- comment path queues the correct job exactly once.
  insert into public.posts(id,user_id,caption,eaten_at,status,visibility,created_at) values
   (x,u,'Rice','2026-12-20 13:00:00+00','processing','everyone','2026-12-20 13:00:00+00');
  insert into public.jobs(id,post_id,kind,status,attempts,error,created_at,payload) values
   (a4,x,'analyze','finished',0,null,'2026-12-20 13:00:00+00','{"post_ownership":true}');
  update public.posts set active_job_id=a4 where id=x;
  update public.posts set status='ready',analysis_initialized_at=now() where id=x;
  perform public.append_post_comment(x,u,'less rice');
  if (select count(*) from public.jobs where post_id=x and kind='correct' and status='queued')<>1 then raise exception 'comment after finish did not queue exactly one correction'; end if;
 end $x$;
 do $u$ declare u uuid; done uuid:=gen_random_uuid(); a2 uuid:=gen_random_uuid(); c2 uuid:=gen_random_uuid(); begin
  select id into u from public.profiles where handle like 'grp_%' order by created_at desc limit 1;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',u,'role','authenticated')::text,true);
  -- A real finished correction after the failed analyze keeps the meal excluded:
  -- the active job is still the failed correct job, with a finished correct job
  -- created after the failed analyze.
  insert into public.posts(id,user_id,caption,eaten_at,status,visibility,fail_reason,created_at) values
   (done,u,'done','2026-12-20 09:00:00+00','failed','everyone','Initial meal analysis has not completed. Retry the meal analysis first.','2026-12-20 09:00:00+00');
  insert into public.jobs(id,post_id,kind,status,attempts,error,created_at,finished_at,payload) values
   (a2,done,'analyze','error',1,'fdc: search failed with 400.','2026-12-20 09:00:00+00','2026-12-20 09:00:20+00','{"post_ownership":true}'),
   (c2,done,'correct','error',3,'Initial meal analysis has not completed. Retry the meal analysis first.','2026-12-20 09:02:00+00','2026-12-20 09:02:01+00','{"post_ownership":true}'),
   (gen_random_uuid(),done,'correct','finished',3,null,'2026-12-20 09:05:00+00','2026-12-20 09:05:30+00','{"post_ownership":true,"correction_applied":true,"correction_pending_ids":"[]"}');
  update public.posts set active_job_id=c2 where id=done;
  update public.fdc_outage_state set recovered_at=null where id;
  if public.recover_fdc_outage_failed_meals('2026-12-20T08:26:00Z',120)<>0 then raise exception 'successful correction recovered'; end if;
 end $u$;
 select 'RECOVERY2_PASS';rollback;`;
 const out=sql(body);
 assert.match(out,/RECOVERY2_PASS/);
});
