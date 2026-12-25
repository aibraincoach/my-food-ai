// #1902 #1939: two workers side by side, and only the attempt that holds a job may end it. Everything rolls back.
import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
function run(body){
 const r=spawnSync('psql',['-X','-qAt','--dbname',process.env.SUPABASE_DB_URL],{input:`\\set ON_ERROR_STOP on
begin;set local lock_timeout='5s';set local statement_timeout='30s';lock public.worker_lease,public.jobs in access exclusive mode;
update public.worker_lease set holder=null,expires_at=null;update public.jobs set status='finished' where status in ('queued','running');
do $t$ declare owner_id uuid:=gen_random_uuid();meal uuid;other uuid;j uuid;k uuid;row_job public.jobs;begin
 insert into auth.users(id) values(owner_id);insert into public.profiles(id,handle) values(owner_id,'slots-'||substr(owner_id::text,1,8));
 insert into public.posts(user_id,status) values(owner_id,'queued') returning id into meal;
 insert into public.posts(user_id,status) values(owner_id,'queued') returning id into other;
${body}
end $t$;select 'passed';rollback;`,encoding:'utf8',timeout:60000});
 assert.ifError(r.error);assert.equal(r.status,0,r.stderr);assert.match(r.stdout,/passed/);
}
test('two holders get a slot each, a third waits, and one renewal or release never touches the other',()=>run(`
 if not public.try_acquire_worker_lease('a',60) or not public.try_acquire_worker_lease('b',60) then raise exception 'two workers did not start';end if;
 if public.try_acquire_worker_lease('c',60) then raise exception 'a third worker started';end if;
 if not public.try_acquire_worker_lease('a',60) or (select count(*) from public.worker_lease where holder='a')<>1 then raise exception 'one holder took two slots';end if;
 update public.worker_lease set expires_at=clock_timestamp()-interval '1 second' where holder='b';
 if public.renew_worker_lease('b',60) then raise exception 'a lapsed slot was renewed';end if;
 if not public.renew_worker_lease('a',60) then raise exception 'a live slot was not renewed';end if;
 if not public.try_acquire_worker_lease('c',60) then raise exception 'the lapsed slot was not reused';end if;
 perform public.release_worker_lease('c');
 if (select count(*) from public.worker_lease where holder is not null)<>1 then raise exception 'release touched another slot';end if;`));
test('a waiting meal wakes a worker at once while one slot is free, and at the first expiry while both are taken',()=>run(`
 insert into public.jobs(post_id,kind,status) values(meal,'analyze','queued');
 perform public.try_acquire_worker_lease('a',60);
 if public.next_worker_wake()>clock_timestamp()+interval '1 second' then raise exception 'a free slot was not used';end if;
 perform public.try_acquire_worker_lease('b',90);
 if public.next_worker_wake() is distinct from (select min(expires_at) from public.worker_lease) then raise exception 'wrong wake with both taken';end if;`));
test('two workers never hold two jobs of one meal, and do work on two meals together',()=>run(`
 insert into public.jobs(post_id,kind,status) values(meal,'analyze','queued') returning id into j;
 insert into public.jobs(post_id,kind,status) values(meal,'recompute','queued');
 insert into public.jobs(post_id,kind,status) values(other,'analyze','queued') returning id into k;
 perform public.claim_owned_job(4);perform public.claim_owned_job(4);perform public.claim_owned_job(4);
 if (select count(*) from public.jobs where status='running' and post_id=meal)<>1 then raise exception 'one meal ran twice';end if;
 if (select status from public.jobs where id=k)<>'running' then raise exception 'the second meal waited';end if;`));
test('a run that lost its job can no longer finish, fail or requeue it, whatever order claims and requeues come in',()=>run(`
 insert into public.jobs(post_id,kind,status) values(meal,'analyze','queued') returning id into j;
 perform public.claim_owned_job(4);
 update public.jobs set started_at=clock_timestamp()-interval '400 seconds' where id=j;
 perform public.recover_abandoned_jobs(clock_timestamp());
 for i in 1..2 loop
  update public.jobs set run_after=clock_timestamp()-interval '1 second' where id=j;perform public.claim_owned_job(4);
  if public.finish_job(j,1,false) or public.fail_job(j,1,'late',false) or public.requeue_rate_limited_job(j,1,clock_timestamp(),'fdc: rate limited','{}') then raise exception 'a stale run ended round %',i;end if;
  if (select status||attempts from public.jobs where id=j)<>'running2' then raise exception 'round %: %',i,(select status||attempts from public.jobs where id=j);end if;
  if i=1 and not public.requeue_rate_limited_job(j,2,clock_timestamp(),'fdc: rate limited','{"fdc_requeues":1}') then raise exception 'the current run could not requeue';end if;
 end loop;
 if not public.finish_job(j,2,false,'note') then raise exception 'the current run could not finish';end if;
 if public.finish_job(j,2,false) then raise exception 'finished twice';end if;
 select * into row_job from public.jobs where id=j;
 if row_job.status<>'finished' or row_job.error<>'note' or row_job.payload->>'fdc_requeues'<>'1' then raise exception 'wrong ending %',row_job;end if;`));
test('a requeue keeps what the handler wrote to the payload during the run',()=>run(`
 insert into public.jobs(post_id,kind,status) values(meal,'analyze','queued') returning id into j;perform public.claim_owned_job(4);
 update public.jobs set payload=payload||'{"correction_from_sequence":7}' where id=j;
 perform public.requeue_rate_limited_job(j,1,clock_timestamp(),'fdc: unavailable','{"fdc_outage_requeues":1}');
 select * into row_job from public.jobs where id=j;
 if row_job.payload->>'correction_from_sequence'<>'7' or row_job.payload->>'fdc_outage_requeues'<>'1' then raise exception 'payload lost: %',row_job.payload;end if;`));
test('only the server may end a job, and only by its attempt',()=>run(`
 if exists(select 1 from pg_proc p,unnest(array['anon','authenticated']) r where p.pronamespace='public'::regnamespace and p.proname in ('lock_job_attempt','finish_job','fail_job','requeue_rate_limited_job') and has_function_privilege(r,p.oid,'execute')) then raise exception 'a client can end jobs';end if;
 if has_function_privilege('service_role','public.fail_job(uuid,text,boolean)','execute') or has_function_privilege('service_role','public.requeue_rate_limited_job(uuid,timestamptz,text)','execute') then raise exception 'the unnumbered endings are still open to the app';end if;`));
test('before 0207 there is one slot: a second worker waits, and the wake waits with it',()=>run(`
 delete from public.worker_lease where id=2;
 insert into public.jobs(post_id,kind,status) values(meal,'analyze','queued');
 if not public.try_acquire_worker_lease('a',60) then raise exception 'the one slot was not given';end if;
 if public.try_acquire_worker_lease('b',60) then raise exception 'a worker the old app cannot see was started';end if;
 if public.next_worker_wake() is distinct from (select expires_at from public.worker_lease where id=1) then raise exception 'woke before the slot was free';end if;`));
