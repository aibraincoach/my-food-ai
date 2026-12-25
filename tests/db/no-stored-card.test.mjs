// #1434: no picture of a meal's results is stored, so nothing in the job queue waits for one.
import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
const sql=input=>{const run=spawnSync('psql',['-X','-qAt','-v','ON_ERROR_STOP=1','--dbname',process.env.SUPABASE_DB_URL],{input,encoding:'utf8',timeout:20000});assert.equal(run.status,0,run.stderr);return run.stdout.trim();};
test('no database function makes, stores or waits for a results picture',()=>{
 assert.equal(sql("select string_agg(proname,',' order by proname) from pg_proc where pronamespace='public'::regnamespace and (prosrc ~ 'card_backfill|publish_results_card' or proname in('publish_results_card','enqueue_card_backfill'));"),'');
});
test('an old picture job cannot hold a meal back or change it',()=>{
 assert.equal(sql(`begin;
do $$ declare u uuid:=gen_random_uuid();p uuid;old uuid;work uuid;claimed public.jobs;begin
 insert into auth.users(id)values(u);insert into profiles(id,handle)values(u,'old-card-'||u);
 insert into posts(user_id,status)values(u,'queued')returning id into p;
 insert into jobs(post_id,kind,status,priority,attempts,started_at)values(p,'card_backfill','running',1,1,clock_timestamp())returning id into old;
 update jobs set status='finished' where status='queued';
 insert into jobs(post_id,kind,status,priority,run_after)values(p,'recompute','queued',100,clock_timestamp()-interval '1 minute')returning id into work;
 claimed:=claim_owned_job();
 if claimed.id is distinct from work then raise exception 'the old job held the meal back';end if;
 perform fail_job(old,'worker: unknown job kind.',false);
 if (select status from posts where id=p)<>'processing' or (select active_job_id from posts where id=p)<>work then raise exception 'the old job changed the meal';end if;
end $$;select 'ok';rollback;`),'ok');
});
