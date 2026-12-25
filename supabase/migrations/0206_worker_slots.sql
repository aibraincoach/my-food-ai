-- #1902 #1939: two workers may run at once, each a whole run of its own with its own lease, and a run can only
-- finish, fail or requeue the attempt it claimed. The old function shapes stay until the new app is live (0207), and so
-- does the single slot: the old app only knows slot 1, so 0207 adds the second.
begin;
set local lock_timeout='1s';
set local statement_timeout='10s';
alter table public.worker_lease drop constraint worker_lease_id_check;
alter table public.worker_lease add constraint worker_lease_id_check check (id in (1,2));

create or replace function public.try_acquire_worker_lease(p_holder text,ttl_seconds integer default 300) returns boolean
language plpgsql security definer set search_path=public,pg_temp as $$
declare free_slot int; v_now timestamptz;
begin
 insert into public.worker_lease(id) values(1) on conflict(id) do nothing;
 -- Every slot is locked, lowest first, so two callers never take the same one.
 perform 1 from public.worker_lease order by id for update;
 v_now:=clock_timestamp();
 update public.worker_lease set expires_at=v_now+make_interval(secs=>ttl_seconds) where holder=p_holder and expires_at>v_now;
 if found then return true;end if;
 select id into free_slot from public.worker_lease where expires_at is null or expires_at<=v_now order by id limit 1;
 if free_slot is null then return false;end if;
 -- Recovery goes by the age of a job, not by who holds a slot: a job older than any run can last has lost its worker.
 perform public.recover_abandoned_jobs(v_now);
 update public.worker_lease set holder=p_holder,expires_at=v_now+make_interval(secs=>ttl_seconds) where id=free_slot;
 return true;
end $$;

create or replace function public.renew_worker_lease(p_holder text,ttl_seconds integer default 300) returns boolean
language plpgsql security definer set search_path=public,pg_temp as $$
begin
 if p_holder is null or length(p_holder)=0 or ttl_seconds is null or ttl_seconds<1 or ttl_seconds>3600 then
  raise exception 'Invalid worker lease renewal';
 end if;
 update public.worker_lease set expires_at=clock_timestamp()+make_interval(secs=>ttl_seconds)
  where holder=p_holder and expires_at>clock_timestamp();
 return found;
end $$;

create or replace function public.release_worker_lease(p_holder text) returns void
language sql security definer set search_path=public,pg_temp as $$
 update public.worker_lease set holder=null,expires_at=null where holder=p_holder;
$$;

create or replace function public.next_worker_wake() returns timestamptz
language sql stable security definer set search_path=public,pg_temp as $$
 -- Wait for a slot only while every one is taken.
 select case when min(wake_at) is null then null else greatest(min(wake_at),
  (select case when count(*)>=(select count(*) from public.worker_lease) then min(expires_at) end from public.worker_lease where expires_at>clock_timestamp())) end from (
  select greatest(j.run_after,coalesce((select max(coalesce(r.started_at,r.created_at)+interval '360 seconds')
   from public.jobs r where r.post_id=j.post_id and r.status='running'
    and r.kind in ('analyze','correct','recompute','remainder','card_backfill','test_noop','test_throw')),j.run_after)) as wake_at
   from public.jobs j where j.status='queued'
  union all
  select coalesce(started_at,created_at)+interval '360 seconds' from public.jobs where status='running'
  union all
  select coalesce((select last_probe_at from public.fdc_outage_state where id) + interval '5 minutes', now())
   where exists (select 1 from public.jobs j join public.posts p on p.id=j.post_id where j.status='queued' and j.error='fdc: unavailable' and p.deleted_at is null)
 ) wakes
$$;

-- Locks the meal, then the job, and says whether this attempt is still the running one.
-- A later claim always carries a higher attempts value, so the number names the attempt.
create function public.lock_job_attempt(p_job_id uuid,p_attempt integer) returns boolean
language plpgsql security definer set search_path=public,pg_temp as $$
declare initial_post_id uuid; job public.jobs;
begin
 select post_id into initial_post_id from public.jobs where id=p_job_id;
 if not found then return false;end if;
 if initial_post_id is not null then perform 1 from public.posts where id=initial_post_id for update;end if;
 select * into job from public.jobs where id=p_job_id for update;
 if not found then return false;end if;
 if job.post_id is distinct from initial_post_id then raise exception 'Job post changed' using errcode='PT409';end if;
 return job.status='running' and job.attempts is not distinct from p_attempt;
end $$;

create function public.finish_job(p_job_id uuid,p_attempt integer,p_superseded boolean,p_note text default null) returns boolean
language plpgsql security definer set search_path=public,pg_temp as $$
begin
 if not public.lock_job_attempt(p_job_id,p_attempt) then return false;end if;
 update public.jobs set status='finished',finished_at=clock_timestamp(),error=case when p_superseded then 'Superseded by newer meal work' else p_note end where id=p_job_id;
 return true;
end $$;

create function public.fail_job(p_job_id uuid,p_attempt integer,p_message text,p_retriable boolean) returns boolean
language plpgsql security definer set search_path=public,pg_temp as $$
begin
 if not public.lock_job_attempt(p_job_id,p_attempt) then return false;end if;
 perform public.fail_job(p_job_id,p_message,p_retriable);
 return true;
end $$;

create function public.requeue_rate_limited_job(p_job_id uuid,p_attempt integer,p_retry_at timestamptz,p_message text,p_counters jsonb) returns boolean
language plpgsql security definer set search_path=public,pg_temp as $$
begin
 if not public.lock_job_attempt(p_job_id,p_attempt) then return false;end if;
 update public.jobs set payload=payload||coalesce(p_counters,'{}'::jsonb) where id=p_job_id;
 perform public.requeue_rate_limited_job(p_job_id,p_retry_at,p_message);
 return true;
end $$;
revoke all on function public.lock_job_attempt(uuid,integer),public.finish_job(uuid,integer,boolean,text),public.fail_job(uuid,integer,text,boolean),
 public.requeue_rate_limited_job(uuid,integer,timestamptz,text,jsonb) from public,anon,authenticated;
grant execute on function public.finish_job(uuid,integer,boolean,text),public.fail_job(uuid,integer,text,boolean),
 public.requeue_rate_limited_job(uuid,integer,timestamptz,text,jsonb) to service_role;
notify pgrst,'reload schema';
commit;
