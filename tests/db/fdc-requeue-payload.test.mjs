// SUPABASE_DB_URL=<isolated migrated database> node --test tests/db/fdc-requeue-payload.test.mjs
// The outage requeue cap counts jobs.payload.fdc_requeues in JS; prove the real
// claim RPC returns that payload to the worker.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';

test('claim_owned_job returns the job payload carrying fdc_requeues',()=>{
 assert.ok(process.env.SUPABASE_DB_URL,'SUPABASE_DB_URL is required');
 const sql=`
 begin;
 set local lock_timeout='5s';set local statement_timeout='20s';
 do $test$ declare target uuid; claimed public.jobs; n int:=0; begin
  insert into public.jobs(kind,status,payload) values('test_noop','queued','{"fdc_requeues":2}'::jsonb) returning id into target;
  loop
   select * into claimed from public.claim_owned_job(4);
   exit when not found;
   n:=n+1;
   if claimed.id=target then
    if claimed.payload->>'fdc_requeues' is distinct from '2' then raise exception 'claim lost the payload: %',claimed.payload; end if;
    if claimed.status<>'running' then raise exception 'claimed job is not running'; end if;
    return;
   end if;
   exit when n>200;
  end loop;
  raise exception 'target job was not claimed';
 end $test$;
 do $test$ declare owner_id uuid:=gen_random_uuid(); post_id uuid; job_id uuid; stored public.jobs; begin
  insert into auth.users(id) values(owner_id);
  insert into public.profiles(id,handle) values(owner_id,'fdc-requeue-'||substr(owner_id::text,1,8));
  insert into public.posts(user_id,status) values(owner_id,'processing') returning id into post_id;
  insert into public.jobs(post_id,kind,status,attempts,payload) values(post_id,'analyze','running',1,'{"post_ownership":true,"fdc_requeues":1}') returning id into job_id;
  update public.posts set active_job_id=job_id where id=post_id;
  perform public.requeue_rate_limited_job(job_id,clock_timestamp()+interval '2 minutes','fdc: unavailable');
  select * into stored from public.jobs where id=job_id;
  if stored.status<>'queued' or stored.payload->>'fdc_requeues' is distinct from '1' then raise exception 'requeue changed status or payload: %',stored.payload; end if;
  if stored.attempts<>0 then raise exception 'requeue consumed a failed attempt: %',stored.attempts; end if;
  if (select fail_reason from public.posts where id=post_id) is distinct from 'fdc: outage waiting' then raise exception 'outage waiting marker missing for fdc: unavailable requeue'; end if;
 end $test$;
 select 'fdc-requeue-payload: passed';rollback;`;
 const run=spawnSync('psql',['-X','-qAt','--dbname',process.env.SUPABASE_DB_URL,'-v','ON_ERROR_STOP=1'],{input:sql,encoding:'utf8',timeout:10000});
 assert.ifError(run.error);assert.equal(run.status,0,run.stderr);assert.match(run.stdout,/fdc-requeue-payload: passed/);
});
