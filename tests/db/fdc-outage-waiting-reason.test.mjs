// SUPABASE_DB_URL=<isolated migrated database> node --test tests/db/fdc-outage-waiting-reason.test.mjs
// #1920: migration 0196 tells a USDA outage wait from a real 429 on posts.fail_reason,
// moves only outage-requeued meals in the backfill, and keeps the outage wake working.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

function sql(input) {
  assert.ok(process.env.SUPABASE_DB_URL, 'SUPABASE_DB_URL is required');
  const run = spawnSync('psql', ['-X', '-qAt', '--dbname', process.env.SUPABASE_DB_URL, '-v', 'ON_ERROR_STOP=1'], { input, encoding: 'utf8', timeout: 20000 });
  assert.ifError(run.error);
  assert.equal(run.status, 0, run.stderr);
  return run.stdout.trim();
}

const migration = readFileSync(new URL('../../supabase/migrations/0196_fdc_outage_waiting_post_reason.sql', import.meta.url), 'utf8');
const start = migration.indexOf("update public.posts p\n set fail_reason = 'fdc: outage waiting'");
const end = migration.indexOf("  );", start);
assert.ok(start >= 0 && end > start, 'backfill statement present in migration');
const backfill = migration.slice(start, end + "  );".length);

test('0196: outage vs 429 reason, recovery reason, backfill and outage wake', () => {
  const out = sql(`
  begin;
  set local lock_timeout='5s';set local statement_timeout='20s';
  do $test$ declare owner_id uuid:=gen_random_uuid(); p_out uuid; j_out uuid; p_429 uuid; j_429 uuid; p_rec uuid; j_rec uuid; r public.posts;
  begin
   insert into auth.users(id) values(owner_id);
   insert into public.profiles(id,handle) values(owner_id,'fdc-reason-'||substr(owner_id::text,1,8));
   update public.worker_lease set expires_at=clock_timestamp()-interval '1 hour' where id=1;

   -- An outage requeue writes the outage waiting reason; a 429 keeps the busy reason.
   insert into public.posts(user_id,status) values(owner_id,'processing') returning id into p_out;
   insert into public.jobs(post_id,kind,status,attempts,payload) values(p_out,'analyze','running',1,'{"post_ownership":true}') returning id into j_out;
   update public.posts set active_job_id=j_out where id=p_out;
   perform public.requeue_rate_limited_job(j_out,clock_timestamp()+interval '2 minutes','fdc: unavailable');
   if (select fail_reason from public.posts where id=p_out) is distinct from 'fdc: outage waiting' then raise exception 'outage requeue reason %',(select fail_reason from public.posts where id=p_out); end if;

   insert into public.posts(user_id,status) values(owner_id,'processing') returning id into p_429;
   insert into public.jobs(post_id,kind,status,attempts,payload) values(p_429,'analyze','running',1,'{"post_ownership":true}') returning id into j_429;
   update public.posts set active_job_id=j_429 where id=p_429;
   perform public.requeue_rate_limited_job(j_429,clock_timestamp()+interval '2 minutes','Too many requests');
   if (select fail_reason from public.posts where id=p_429) is distinct from 'fdc: rate limited' then raise exception '429 requeue reason %',(select fail_reason from public.posts where id=p_429); end if;

   -- The outage recovery path writes the outage waiting reason too.
   insert into public.posts(user_id,status,fail_reason,created_at) values(owner_id,'failed','fdc: unavailable','2026-12-20T09:00:00Z') returning id into p_rec;
   insert into public.jobs(post_id,kind,status,error,created_at,finished_at) values(p_rec,'analyze','error','fdc: unavailable','2026-12-20T09:00:00Z','2026-12-20T09:01:00Z') returning id into j_rec;
   update public.posts set active_job_id=j_rec where id=p_rec;
   update public.fdc_outage_state set recovered_at=null where id;
   if public.recover_fdc_outage_failed_meals('2026-12-20T08:26:00Z',120) < 1 then raise exception 'recovery selected nothing'; end if;
   if (select status from public.posts where id=p_rec)<>'processing' or (select fail_reason from public.posts where id=p_rec) is distinct from 'fdc: outage waiting' then raise exception 'recovery reason %',(select fail_reason from public.posts where id=p_rec); end if;

   -- Outage wake still finds the waiting job (keyed on the job error, not the post reason).
   if public.fdc_outage_waiting_jobs() < 1 then raise exception 'outage wake lost the waiting job'; end if;
   if not public.claim_fdc_outage_probe() then raise exception 'probe not claimed while an outage job waits'; end if;
   update public.jobs set run_after=clock_timestamp()+interval '10 minutes' where id=j_out;
   if public.release_fdc_outage_jobs(10,20) < 1 then raise exception 'outage release did not see the waiting job'; end if;
  end $test$;
  select 'fdc-outage-waiting-reason: passed';rollback;`);
  assert.match(out, /fdc-outage-waiting-reason: passed/);
});

test('0196 backfill moves only waiting meals whose job has fdc_outage_requeues > 0', () => {
  const out = sql(`
  begin;
  set local lock_timeout='5s';set local statement_timeout='20s';
  do $seed$ declare owner_id uuid:=gen_random_uuid(); a uuid:=gen_random_uuid(); b uuid:=gen_random_uuid(); c uuid:=gen_random_uuid(); d uuid:=gen_random_uuid(); e uuid:=gen_random_uuid(); f uuid:=gen_random_uuid(); ja uuid:=gen_random_uuid(); jb uuid:=gen_random_uuid(); jc uuid:=gen_random_uuid(); jd uuid:=gen_random_uuid(); je uuid:=gen_random_uuid(); jf uuid:=gen_random_uuid();
  begin
   insert into auth.users(id) values(owner_id);
   insert into public.profiles(id,handle) values(owner_id,'fdc-backfill-'||substr(owner_id::text,1,8));
   insert into public.posts(id,user_id,status,fail_reason,deleted_at) values
    (a,owner_id,'processing','fdc: rate limited',null),
    (b,owner_id,'processing','fdc: rate limited',null),
    (c,owner_id,'processing','fdc: rate limited',null),
    (d,owner_id,'processing','fdc: rate limited',null),
    (e,owner_id,'processing','fdc: rate limited',now()),
    (f,owner_id,'processing','fdc: rate limited',null);
   insert into public.jobs(id,post_id,kind,status,error,payload) values
    (ja,a,'analyze','queued','fdc: unavailable','{"fdc_outage_requeues":2}'),
    (jb,b,'analyze','queued','fdc: unavailable','{"fdc_outage_requeues":0}'),
    (jc,c,'analyze','queued','fdc: unavailable','{"fdc_requeues":3}'),
    (jd,d,'analyze','queued','fdc: rate limited','{"fdc_outage_requeues":4}'),
    (je,e,'analyze','queued','fdc: unavailable','{"fdc_outage_requeues":5}'),
    (jf,f,'analyze','queued','fdc: unavailable','{"fdc_recovered":true}');
   update public.posts p set active_job_id=j.id from public.jobs j where j.post_id=p.id and p.id in (a,b,c,d,e,f);
  end $seed$;
  ${backfill}
  do $check$ declare owner uuid; a uuid; b uuid; c uuid; d uuid; e uuid; f uuid; moved int;
  begin
   select id into owner from public.profiles where handle like 'fdc-backfill-%' order by created_at desc limit 1;
   select p.id into a from public.posts p join public.jobs j on j.id=p.active_job_id where p.user_id=owner and j.payload->>'fdc_outage_requeues'='2';
   select p.id into b from public.posts p join public.jobs j on j.id=p.active_job_id where p.user_id=owner and j.payload->>'fdc_outage_requeues'='0';
   select p.id into c from public.posts p join public.jobs j on j.id=p.active_job_id where p.user_id=owner and j.payload ? 'fdc_requeues';
   select p.id into d from public.posts p join public.jobs j on j.id=p.active_job_id where p.user_id=owner and j.error='fdc: rate limited';
   select p.id into e from public.posts where user_id=owner and deleted_at is not null;
   select p.id into f from public.posts p join public.jobs j on j.id=p.active_job_id where p.user_id=owner and coalesce((j.payload->>'fdc_recovered')::boolean,false);
   moved:=(select count(*) from public.posts where user_id=owner and fail_reason='fdc: outage waiting');
   if moved <> 2 then raise exception 'backfill moved % posts, expected 2',moved; end if;
   if (select fail_reason from public.posts where id=a) is distinct from 'fdc: outage waiting' then raise exception 'outage-requeued row not moved'; end if;
   if (select fail_reason from public.posts where id=f) is distinct from 'fdc: outage waiting' then raise exception 'recovered row not moved'; end if;
   if (select fail_reason from public.posts where id=b) is distinct from 'fdc: rate limited' then raise exception 'zero-counter row moved'; end if;
   if (select fail_reason from public.posts where id=c) is distinct from 'fdc: rate limited' then raise exception '429-counter-only row moved'; end if;
   if (select fail_reason from public.posts where id=d) is distinct from 'fdc: rate limited' then raise exception '429 waiting row moved'; end if;
   if (select fail_reason from public.posts where id=e) is distinct from 'fdc: rate limited' then raise exception 'deleted row moved'; end if;
  end $check$;
  select 'fdc-outage-backfill: passed';rollback;`);
  assert.match(out, /fdc-outage-backfill: passed/);
});
