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

test('outage state, probe throttle, staggered release and probe wake', () => {
  const out = sql(`
  begin;
  set local lock_timeout='5s';set local statement_timeout='20s';
  do $test$ <<blk>> declare changed boolean; probe boolean; released int; wake timestamptz;
   owner_id uuid:=gen_random_uuid(); post_id uuid; deleted_post uuid;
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
   update public.fdc_outage_state set outage_active=false, outage_started_at=null, outage_ended_at=null, last_probe_at=null where id;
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
  end $test$;
  select 'fdc-outage-window: passed';rollback;`);
  assert.match(out, /fdc-outage-window: passed/);
});

test('a meal that waited out an outage and reaches ready sends exactly one ready notification', async () => {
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
    sql(`insert into posts(id,user_id,caption,eaten_at,status,fail_reason,created_at)values('${postId}','${owner}','Barley mushroom pilaf','2026-12-20T14:50:00Z','processing','fdc: outage waiting','2026-12-20T14:52:00Z');insert into jobs(post_id,kind,status,attempts,error,created_at,payload)values('${postId}','analyze','queued',0,'fdc: unavailable','2026-12-20T14:52:00Z','{"fdc_outage_requeues":3}');update posts set active_job_id=(select id from jobs where post_id='${postId}') where id='${postId}';`);
    const job = checked(await admin.from('jobs').select('id,status,error,payload').eq('post_id', postId).single());
    assert.equal(job.status, 'queued');
    assert.equal(job.error, 'fdc: unavailable');
    // The waiting job is claimed and runs through the normal analysis path.
    sql(`update jobs set status='running',started_at=now() where id='${job.id}';`);
    const named = await analyzePost(admin, postId, '', job.id);
    await exports.persistAnalysis(admin, named, [nutrition], job.id);
    const post = checked(await admin.from('posts').select('status').eq('id', postId).single());
    assert.equal(post.status, 'ready');
    const ready = pushed.filter(p => p.title !== 'Your meal needs a reply');
    assert.equal(ready.length, 1, 'exactly one ready notification for the meal');
    assert.equal(ready[0].postId, postId);
  } finally {
    webpush.sendNotification = oldPush; globalThis.fetch = oldFetch;
    envNames.forEach((name, i) => { if (previous[i] === undefined) delete process.env[name]; else process.env[name] = previous[i]; });
    await fake.close();
    sql(`delete from posts where user_id='${owner}';delete from profiles where id='${owner}';delete from auth.users where id='${owner}';`);
    assert.equal(sql(`select count(*)from auth.users where id='${owner}'`), '0');
  }
});

test('a comment on a meal waiting through an outage is applied once, after the analysis succeeds',()=>{
 const body=`begin;
 do $f$ declare u uuid:=gen_random_uuid(); begin
  insert into auth.users(id) values(u);
  insert into public.profiles(id,handle) values(u,'grp_'||substr(u::text,1,8));
 end $f$;
 do $v$ declare u uuid; w uuid:=gen_random_uuid(); a3 uuid:=gen_random_uuid(); c3 uuid:=gen_random_uuid(); begin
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
 select 'WAITING_COMMENT_PASS';rollback;`;
 const out=sql(body);
 assert.match(out,/WAITING_COMMENT_PASS/);
});
