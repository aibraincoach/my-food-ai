-- Undo 0206: one worker at a time again. Put the previous app back first; the new one calls the functions dropped here.
begin;
set local lock_timeout='1s';
set local statement_timeout='10s';
create or replace function public.try_acquire_worker_lease(p_holder text,ttl_seconds int default 300)
returns boolean language plpgsql security definer set search_path=public,pg_temp as $$
declare lease public.worker_lease; v_now timestamptz:=clock_timestamp();
begin
 insert into public.worker_lease(id)values(1)on conflict(id)do nothing;
 select * into lease from public.worker_lease where id=1 for update;
 if lease.expires_at>v_now then
  if lease.holder is distinct from p_holder then return false;end if;
  update public.worker_lease set expires_at=v_now+make_interval(secs=>ttl_seconds) where id=1;
  return true;
 end if;
 -- While this row is locked no other caller can acquire a live worker lease.
 perform public.recover_abandoned_jobs(v_now);
 update public.worker_lease set holder=p_holder,expires_at=v_now+make_interval(secs=>ttl_seconds)where id=1;
 return true;
end $$;

create or replace function public.renew_worker_lease(p_holder text, ttl_seconds int default 300)
returns boolean language plpgsql security definer set search_path=public,pg_temp as $$
declare changed int;
begin
 if p_holder is null or length(p_holder)=0 or ttl_seconds is null or ttl_seconds<1 or ttl_seconds>3600 then
  raise exception 'Invalid worker lease renewal';
 end if;
 update public.worker_lease set expires_at=clock_timestamp()+make_interval(secs=>ttl_seconds)
  where id=1 and holder=p_holder and expires_at>clock_timestamp();
 get diagnostics changed=row_count;
 return changed=1;
end $$;

create or replace function public.release_worker_lease(p_holder text) returns void
language sql security definer set search_path=public,pg_temp as $$
 update public.worker_lease set holder=null,expires_at=null where id=1 and holder=p_holder;
$$;

create or replace function public.next_worker_wake() returns timestamptz
language sql stable security definer set search_path=public,pg_temp as $$
 select case when min(wake_at) is null then null else greatest(min(wake_at),
  (select expires_at from public.worker_lease where id=1)) end from (
  select greatest(j.run_after,coalesce((select max(coalesce(r.started_at,r.created_at)+interval '360 seconds')
   from public.jobs r where r.post_id=j.post_id and r.status='running'
    and r.kind in ('analyze','correct','recompute','card_backfill','test_noop','test_throw')),j.run_after)) as wake_at
   from public.jobs j where j.status='queued'
  union all
  select coalesce(started_at,created_at)+interval '360 seconds' from public.jobs where status='running'
  union all
  select coalesce((select last_probe_at from public.fdc_outage_state where id) + interval '5 minutes', now())
   where exists (select 1 from public.jobs j join public.posts p on p.id=j.post_id where j.status='queued' and j.error='fdc: unavailable' and p.deleted_at is null)
 ) wakes
$$;

drop function public.requeue_rate_limited_job(uuid,integer,timestamptz,text,jsonb);
drop function public.fail_job(uuid,integer,text,boolean);
drop function public.finish_job(uuid,integer,boolean,text);
drop function public.lock_job_attempt(uuid,integer);
delete from public.worker_lease where id=2;
alter table public.worker_lease drop constraint worker_lease_id_check;
alter table public.worker_lease add constraint worker_lease_id_check check (id=1);
notify pgrst,'reload schema';
commit;
