begin;
set local lock_timeout='1s';set local statement_timeout='5s';
select cron.unschedule(jobid)from cron.job where jobname='my-food-ai-retention-small-rate-logs';
drop function public.retention_small_rate_logs_batch(integer);
drop index public.agent_token_hits_retention_minute;
drop index public.social_search_hits_retention_minute;
notify pgrst,'reload schema';
commit;
