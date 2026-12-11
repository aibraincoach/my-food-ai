-- Root-selected single run only, after the counts-only receipt and reviewed apply.
begin;
set local statement_timeout='5s';set local lock_timeout='1s';
set local role service_role;
select public.retention_small_rate_logs_batch(1000);
commit;
