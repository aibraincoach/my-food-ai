-- Apply only after the app that calls the functions of 0206 is live.
-- The app may end a job only by its attempt; the older shapes stay as the inner step and for recovery. #1906's one-time recovery is spent.
begin;
set local lock_timeout='1s';
set local statement_timeout='10s';
revoke execute on function public.fail_job(uuid,text,boolean),public.requeue_rate_limited_job(uuid,timestamptz,text) from service_role;
drop function public.recover_fdc_outage_failed_meals(timestamptz,integer);
alter table public.fdc_outage_state drop column recovered_at;
-- The second worker slot (0206).
insert into public.worker_lease(id) values(1),(2) on conflict(id) do nothing;
notify pgrst,'reload schema';
commit;
