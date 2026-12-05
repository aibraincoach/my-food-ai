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

function run(sql, transaction = true) {
  assert.equal(process.env.MFA_TEST_DISPOSABLE, '1');
  const url = new URL(process.env.SUPABASE_DB_URL);
  assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname));
  return spawnSync('psql', ['-X', '-qAt', '-v', 'ON_ERROR_STOP=1', '--dbname', url.href], {
    input: transaction ? 'begin; set local lock_timeout=\'1s\'; set local statement_timeout=\'5s\';\n' + sql + '\nrollback;\n' : sql,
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


test('24 hourly stored commands clear a 100-meal day of expired traces while one daily command leaves half', t => {
  const exec = sql => {
    const result = run(sql, false);
    assert.ifError(result.error);
    assert.equal(result.status, 0, result.stderr);
    return result.stdout.trim();
  };
  const query = sql => JSON.parse(exec(sql));
  // A blank disposable database is required: these are the real table definitions
  // and retention functions, with a minimal meal-key table for their foreign key.
  const existing = query("select json_build_object('posts',to_regclass('public.posts'),'calls',to_regclass('public.model_calls'),'summary',to_regclass('public.retention_summary'),'batch',to_regprocedure('public.retention_traces_batch(integer)'),'candidates',to_regprocedure('public.retention_trace_candidates(timestamp with time zone)')); ");
  assert.ok(Object.values(existing).every(value => value === null), 'Capacity test needs a blank disposable pg_cron database');
  const jobs = () => query("select coalesce(json_agg(to_jsonb(j) order by jobname),'[]'::json) from cron.job j where username=current_user and jobname in ('my-food-ai-retention-cron-runs','my-food-ai-retention-model-calls','my-food-ai-retention-jobs');");
  const originalJobs = jobs();
  const modelTable = read('0014_model_calls.sql').match(/create table public\.model_calls \([\s\S]*?\n\);/)[0];
  const summaryTable = read('0071_job_retention.sql').match(/create table public\.retention_summary \([\s\S]*?\n\);/)[0];
  const candidates = read('0090_nutrition_resolution_facts.sql').match(/create or replace function public\.retention_trace_candidates\(p_now timestamptz\)[\s\S]*?\$\$;/)[0];
  const seed = () => exec("truncate public.model_calls,public.retention_summary;insert into public.model_calls(post_id,kind,started_at,duration_ms,request_text)select p.id,'spark_identify',clock_timestamp()-interval '60 days',1,repeat('fixture',73) from public.posts p cross join generate_series(1,20);insert into public.model_calls(post_id,kind,started_at,duration_ms,request_text)select id,'spark_identify',clock_timestamp()-interval '1 day',1,'new fixture'from public.posts;");
  const counts = () => query("select json_build_object('old',(select count(*)from public.model_calls where started_at<clock_timestamp()-interval '30 days'),'recentIds',(select json_agg(id order by id)from public.model_calls where started_at>=clock_timestamp()-interval '30 days'),'deleted',coalesce((select sum(deleted)from public.retention_summary where table_name='model_calls'),0));");
  const job = () => query("select json_build_object('id',jobid,'schedule',schedule,'command',command)from cron.job where jobname='my-food-ai-retention-model-calls' and username=current_user;");
  let owned = false;
  try {
    exec(`begin;set local statement_timeout='5s';create table public.posts(id uuid primary key);${modelTable}${summaryTable}${candidates}${batch}create index model_calls_started on public.model_calls(started_at);insert into public.posts(id)select gen_random_uuid()from generate_series(1,100);commit;`);
    owned = true;
    exec('begin;' + setup + 'commit;');
    seed();
    const daily = job(), dailyBefore = counts();
    assert.equal(daily.schedule, '20 3 * * *');
    assert.equal(dailyBefore.old, 2000);
    assert.equal(dailyBefore.recentIds.length, 100);
    exec(daily.command); // The actual command read from cron.job, including its transaction and caps.
    const dailyAfter = counts();
    assert.equal(dailyAfter.old, 1000, 'One daily batch leaves half a day of expired writes');
    assert.equal(dailyAfter.deleted, 1000);
    assert.deepEqual(dailyAfter.recentIds, dailyBefore.recentIds);

    seed();
    const hourlyBefore = counts();
    exec('begin;' + migration + 'commit;');
    const hourly = job();
    assert.equal(hourly.schedule, '20 * * * *');
    assert.equal(hourly.command, daily.command, 'Schedule change must not alter the stored command');
    for (let hour = 0; hour < 24; hour++) exec(hourly.command);
    const hourlyAfter = counts();
    assert.equal(hourlyAfter.old, 0, 'A day of hourly batches removes all 2000 expired rows');
    assert.equal(hourlyAfter.deleted, 2000);
    assert.deepEqual(hourlyAfter.recentIds, hourlyBefore.recentIds, 'Every newer trace survives unchanged');
    t.diagnostic(JSON.stringify({expiredSeeded:2000,meals:100,tracesPerMeal:20,dailyRuns:1,dailyRemaining:dailyAfter.old,hourlyRuns:24,hourlyRemaining:hourlyAfter.old,recentRetained:hourlyAfter.recentIds.length,deleted:hourlyAfter.deleted}));
  } finally {
    if (owned) {
      for (const current of jobs()) {
        const prior = originalJobs.find(row => row.jobid === current.jobid);
        if (prior) {
          const literal = value => "'" + String(value).replaceAll("'", "''") + "'";
          exec(`select cron.alter_job(${current.jobid},schedule := ${literal(prior.schedule)},command := ${literal(prior.command)},database := ${literal(prior.database)},username := ${literal(prior.username)},active := ${prior.active});`);
        } else exec(`select cron.unschedule(${current.jobid});`);
      }
      exec('drop function public.retention_traces_batch(integer);drop function public.retention_trace_candidates(timestamp with time zone);drop table public.model_calls,public.retention_summary,public.posts;');
      assert.deepEqual(jobs(), originalJobs, 'Capacity fixture restores every scheduler field');
    }
  }
});
