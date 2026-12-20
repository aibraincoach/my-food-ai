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
 select 'fdc-requeue-payload: passed';rollback;`;
 const run=spawnSync('psql',['-X','-qAt','--dbname',process.env.SUPABASE_DB_URL,'-v','ON_ERROR_STOP=1'],{input:sql,encoding:'utf8',timeout:10000});
 assert.ifError(run.error);assert.equal(run.status,0,run.stderr);assert.match(run.stdout,/fdc-requeue-payload: passed/);
});
