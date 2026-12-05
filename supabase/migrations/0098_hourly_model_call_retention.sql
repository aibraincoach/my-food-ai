-- #1564. Depends on 0091. Change only the existing model-call job's schedule.
begin;
set local lock_timeout='1s';
set local statement_timeout='5s';
do $$
declare
  v_job cron.job%rowtype;
  v_after jsonb;
begin
  select * into strict v_job from cron.job
    where jobname='my-food-ai-retention-model-calls';
  if not v_job.active or v_job.command is distinct from
    'begin; set local lock_timeout=''1s''; set local statement_timeout=''5s''; select public.retention_traces_batch(1000); commit;' then
    raise exception 'Unexpected model-call retention job; review its snapshot before applying';
  end if;
  perform cron.alter_job(v_job.jobid, schedule := '20 * * * *');
  select to_jsonb(j) into strict v_after from cron.job j where j.jobid=v_job.jobid;
  if v_after->>'schedule' is distinct from '20 * * * *'
    or (v_after-'schedule') is distinct from (to_jsonb(v_job)-'schedule') then
    raise exception 'Retention job changed beyond its schedule';
  end if;
end $$;
commit;
