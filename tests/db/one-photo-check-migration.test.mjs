// #2043: migration 0219 deletes photo_check rows and restores the constraint without them.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';

const strip = sql => sql.replace(/^begin;\s*/m, '').replace(/\s*commit;\s*$/m, '');
const up = strip(readFileSync(new URL('../../supabase/migrations/0219_one_photo_check.sql', import.meta.url), 'utf8'));
const down = strip(readFileSync(new URL('../../supabase/rollbacks/0219_one_photo_check.down.sql', import.meta.url), 'utf8'));

const run = sql => {
  const db = process.env.TEST_SQL_DATABASE_URL ?? process.env.SUPABASE_DB_URL;
  assert.equal(process.env.MFA_TEST_DISPOSABLE, '1');
  assert.ok(db && ['127.0.0.1', 'localhost', '[::1]'].includes(new URL(db).hostname));
  return execFileSync('psql', ['-XqAt', '-v', 'ON_ERROR_STOP=1', db], {
    input: "begin;set local lock_timeout='1s';set local statement_timeout='30s';" + sql + 'rollback;',
    encoding: 'utf8',
    timeout: 60000,
  });
};

test('0219 applies, rolls back and reapplies without leaving photo_check rows', () => {
  const user = randomUUID();
  const post = randomUUID();
  const sql = `
${down}
insert into auth.users(id,email)values('${user}','one-check-${user.slice(0, 8)}@example.invalid');
insert into public.profiles(id,handle)values('${user}','onechk_${user.slice(0, 8)}');
insert into public.posts(id,user_id,caption,status)values('${post}','${user}','fixture','ready');
insert into public.model_calls(post_id,kind,started_at,duration_ms,request_text)
 values('${post}','photo_check',now(),1,'fixture'),('${post}','spark_identify',now(),1,'fixture');
select 'before'||':'||(select count(*)::text from public.model_calls where kind='photo_check');
${up}
select 'after_up'||':'||(select count(*)::text from public.model_calls where kind='photo_check');
do $check$
begin
 begin
  insert into public.model_calls(post_id,kind,started_at,duration_ms,request_text)
   values('${post}','photo_check',now(),1,'rejected');
  raise exception 'photo_check still allowed';
 exception when check_violation then null;
 end;
end $check$;
${down}
insert into public.model_calls(post_id,kind,started_at,duration_ms,request_text)
 values('${post}','photo_check',now(),1,'restored');
select 'after_down'||':'||(select count(*)::text from public.model_calls where kind='photo_check');
${up}
select 'after_reup'||':'||(select count(*)::text from public.model_calls where kind='photo_check');
`;
  const lines = run(sql).trim().split('\n');
  assert.deepEqual(lines, [
    'before:1',
    'after_up:0',
    'after_down:1',
    'after_reup:0',
  ]);
});