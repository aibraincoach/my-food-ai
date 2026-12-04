-- #1480. Depends on 0071-0073. Each daily job deletes one bounded batch only.
-- This may be applied before 0090 under its own order; traces use the installed age rule.
begin;
set local lock_timeout='1s';set local statement_timeout='5s';
select cron.schedule('my-food-ai-retention-cron-runs','10 3 * * *',
 'begin; set local lock_timeout=''1s''; set local statement_timeout=''5s''; select public.retention_cron_runs_batch(5000); commit;');
select cron.schedule('my-food-ai-retention-model-calls','20 3 * * *',
 'begin; set local lock_timeout=''1s''; set local statement_timeout=''5s''; select public.retention_traces_batch(1000); commit;');
select cron.schedule('my-food-ai-retention-jobs','30 3 * * *',
 'begin; set local lock_timeout=''1s''; set local statement_timeout=''5s''; select public.retention_jobs_batch(1000); commit;');
commit;
