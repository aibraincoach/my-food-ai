-- Stops only these three schedules; previously recorded audit counts remain.
begin;
set local lock_timeout='1s';set local statement_timeout='5s';
select cron.unschedule('my-food-ai-retention-cron-runs');
select cron.unschedule('my-food-ai-retention-model-calls');
select cron.unschedule('my-food-ai-retention-jobs');
commit;
