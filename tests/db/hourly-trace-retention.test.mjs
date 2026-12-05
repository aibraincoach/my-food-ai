import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';

const read = name => readFileSync(new URL('../../supabase/migrations/' + name, import.meta.url), 'utf8');
const transactionBody = sql => sql.replace(/^begin;\s*$/mi, '').replace(/^commit;\s*$/mi, '');
const setup = transactionBody(read('0091_daily_retention.sql'));
const migration = transactionBody(read('0098_hourly_model_call_retention.sql'));
const batch = read('0072_trace_retention.sql').match(/create function public\.retention_traces_batch\(p_limit integer\)[\s\S]*?end \$\$;/)[0]
  .replace('create function', 'create or replace function');

function run(sql) {
  assert.equal(process.env.MFA_TEST_DISPOSABLE, '1');
  const url = new URL(process.env.SUPABASE_DB_URL);
  assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname));
  return spawnSync('psql', ['-X', '-qAt', '-v', 'ON_ERROR_STOP=1', '--dbname', url.href], {
    input: 'begin; set local lock_timeout=\'1s\'; set local statement_timeout=\'5s\';\n' + sql + '\nrollback;\n',
    encoding: 'utf8', timeout: 15000,
  });
}

test('hourly retention changes only the named schedule and keeps the bounded command and batch guard', () => {
  const result = run(`${setup}
${batch}
create temporary table mfa_1564_before as select jobid, to_jsonb(j) as value from cron.job j;
create temporary table mfa_1564_function as select md5(pg_get_functiondef('public.retention_traces_batch(integer)'::regprocedure)) as hash;
${migration}
do $checks$
declare v_id bigint; v_schedule text; v_limit integer;
begin
  select jobid, value->>'schedule' into strict v_id, v_schedule
    from mfa_1564_before where value->>'jobname'='my-food-ai-retention-model-calls';
  if (select schedule from cron.job where jobid=v_id) <> '20 * * * *' then raise exception 'Expected hourly at minute20'; end if;
  if (select count(*) from cron.job) <> (select count(*) from mfa_1564_before) then raise exception 'Job identity/count changed'; end if;
  if exists(select 1 from cron.job j full join mfa_1564_before b using(jobid)
    where case when j.jobid=v_id then (to_jsonb(j)-'schedule') is distinct from (b.value-'schedule')
      else to_jsonb(j) is distinct from b.value end) then raise exception 'Unrelated metadata changed'; end if;
  if (select md5(pg_get_functiondef('public.retention_traces_batch(integer)'::regprocedure))) <>
    (select hash from mfa_1564_function) then raise exception 'Batch function changed'; end if;
  foreach v_limit in array array[null::integer,0,1001] loop
    begin
      perform public.retention_traces_batch(v_limit);
      raise exception 'Invalid batch limit accepted';
    exception when invalid_parameter_value then null;
    end;
  end loop;
  perform cron.alter_job(v_id, schedule := v_schedule);
  if exists(select 1 from cron.job j full join mfa_1564_before b using(jobid)
    where to_jsonb(j) is distinct from b.value) then raise exception 'Schedule restore differs from snapshot'; end if;
end $checks$;`);
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr);
});

for (const [name, change, expected] of [
  ['missing job', "select cron.unschedule(jobid) from cron.job where jobname='my-food-ai-retention-model-calls';", /query returned no rows/],
  ['duplicate jobname', "insert into cron.job(schedule,command,nodename,nodeport,database,username,active,jobname) select schedule,command,nodename,nodeport,database,username||'_duplicate',active,jobname from cron.job where jobname='my-food-ai-retention-model-calls';", /query returned more than one row/],
  ['changed command', "update cron.job set command='select 1' where jobname='my-food-ai-retention-model-calls';", /Unexpected model-call retention job/],
  ['paused job', "update cron.job set active=false where jobname='my-food-ai-retention-model-calls';", /Unexpected model-call retention job/],
]) {
  test('hourly retention refuses a ' + name + ' without replacing it', () => {
    const result = run(setup + '\n' + change + '\n' + migration);
    assert.ifError(result.error);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, expected);
  });
}
