// Fixtures roll back.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test from 'node:test';

test('a meal becomes ready only for the job that owns it, after its corrections', () => {
  assert.ok(process.env.SUPABASE_DB_URL);
  const sql = `\\set ON_ERROR_STOP on
begin;
set local lock_timeout='5s';
set local statement_timeout='30s';
do $test$
declare u uuid:=gen_random_uuid(); p uuid; j uuid; previous_job uuid; item uuid; result boolean;
begin
 insert into auth.users(id) values(u);
 insert into profiles(id,handle) values(u,'ready-'||u);
 insert into posts(user_id,status) values(u,'ready') returning id into p;
 insert into post_items(post_id,name,source) values(p,'Rice','model') returning id into item;
 insert into item_nutrition(post_item_id,calories) values(item,100);
 insert into jobs(post_id,kind,status) values(p,'correct','queued') returning id into j;
 insert into jobs(post_id,kind,status) values(p,'analyze','running') returning id into previous_job;
 update posts set active_job_id=previous_job where id=p;
 result := mark_post_ready(p,previous_job);
 if result or (select status from posts where id=p)<>'queued' then raise exception 'meal ready over pending correction'; end if;
 update jobs set status='finished' where id=previous_job;
 update jobs set status='running',payload='{"correction_applied":true,"post_ownership":true}' where id=j;
 update jobs set payload=payload||'{"post_ownership":true}'::jsonb where id=j;
 update posts set active_job_id=j where id=p;
 result := mark_post_ready(p,null);
 if result then raise exception 'null job bypassed active owner'; end if;
 result := mark_post_ready(p,gen_random_uuid());
 if result then raise exception 'foreign job bypassed active owner'; end if;
 result := mark_post_ready(p,j);
 if not result or (select status from posts where id=p)<>'ready' then raise exception 'applied correction blocked publication'; end if;

 previous_job:=j;
 update jobs set status='finished' where id=j;
 -- Completed ownership remains recorded; maintenance must claim its own job.
 result := mark_post_ready(p,null);
 if result then raise exception 'null maintenance bypassed retained owner'; end if;
 result := mark_post_ready(p,j);
 if result then raise exception 'finished job retained publication rights'; end if;
 insert into jobs(post_id,kind,status,attempts) values(p,'recompute','running',3) returning id into j;
 update jobs set payload=payload||'{"post_ownership":true}'::jsonb where id=j;
 update posts set active_job_id=j where id=p;
 result := mark_post_ready(p,j);
 if not result then raise exception 'current owner could not finish'; end if;
 if not exists(select 1 from item_nutrition where post_item_id=item and calories=100) then raise exception 'numbers changed'; end if;
 insert into jobs(post_id,kind,status,attempts) values(p,'analyze','running',3) returning id into j;
 update jobs set payload=payload||'{"post_ownership":true}'::jsonb where id=j;
 update posts set active_job_id=j where id=p;
 perform fail_job(j,'Analysis unavailable',true);
 if (select status from posts where id=p)<>'failed' then raise exception 'analysis failure was not recorded'; end if;
 result := mark_post_ready(p,previous_job);
 if result or (select status from posts where id=p)<>'failed' then raise exception 'stale job cleared terminal failure'; end if;

 update posts set status='processing',active_job_id=null where id=p;
 result := mark_post_ready(p,null);
 if result then raise exception 'unowned processing meal published'; end if;
 update posts set status='ready' where id=p;
 result := mark_post_ready(p,null);
 if not result then raise exception 'ready maintenance blocked'; end if;
end;
$test$;
rollback;`;
  const result = spawnSync('psql', ['-X','-q','--dbname',process.env.SUPABASE_DB_URL], { input: sql, encoding: 'utf8', timeout: 90000 });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr);
});
