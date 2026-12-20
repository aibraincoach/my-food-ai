-- #1906 reopened (PM14 urgent, Dec 20 2026): meals wait up to 24 hours through a
-- USDA FoodData Central outage, the cron probes lightly while meals wait, waiting
-- meals are released a few at a time when USDA answers, and meals that already
-- failed in this outage go back to waiting once each.
--
-- One tiny service-only state row holds the probe throttle, the start/end marks and
-- the one-time recovery marker. No public path reads it.

create table public.fdc_outage_state (
  id boolean primary key default true check (id),
  outage_active boolean not null default false,
  last_probe_at timestamptz,
  outage_started_at timestamptz,
  outage_ended_at timestamptz,
  recovered_at timestamptz,
  updated_at timestamptz not null default clock_timestamp()
);
alter table public.fdc_outage_state enable row level security;
revoke all on public.fdc_outage_state from public, anon, authenticated;
grant select, insert, update, delete on public.fdc_outage_state to service_role;

insert into public.fdc_outage_state(id) values (true) on conflict (id) do nothing;

-- The minute cron wakes the tick at the earliest queued job. While outage jobs
-- wait (queued with error 'fdc: unavailable'), also wake at the next probe time
-- so the light USDA check runs at most once every five minutes.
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
revoke all on function public.next_worker_wake() from public,anon,authenticated;
grant execute on function public.next_worker_wake() to service_role;

-- Start mark: true only for the transition into an active outage, so the start
-- mark is recorded once per outage. The first FdcUnavailable requeue calls this.
create or replace function public.note_fdc_outage_start() returns boolean
language plpgsql security definer set search_path=public,pg_temp as $$
declare changed boolean;
begin
 insert into public.fdc_outage_state(id) values (true) on conflict (id) do nothing;
 update public.fdc_outage_state
  set outage_active=true, outage_started_at=clock_timestamp(), updated_at=clock_timestamp()
  where id and not outage_active returning true into changed;
 return coalesce(changed,false);
end $$;
revoke all on function public.note_fdc_outage_start() from public,anon,authenticated;
grant execute on function public.note_fdc_outage_start() to service_role;

-- End mark: true only for the transition out of an active outage, so the end
-- mark is recorded once when the probe first answers normally.
create or replace function public.note_fdc_outage_end() returns boolean
language plpgsql security definer set search_path=public,pg_temp as $$
declare changed boolean;
begin
 update public.fdc_outage_state
  set outage_active=false, outage_ended_at=clock_timestamp(), updated_at=clock_timestamp()
  where id and outage_active returning true into changed;
 return coalesce(changed,false);
end $$;
revoke all on function public.note_fdc_outage_end() from public,anon,authenticated;
grant execute on function public.note_fdc_outage_end() to service_role;

-- Claim the next light probe: at most one every five minutes, only while outage
-- jobs wait. Concurrent ticks never both win.
create or replace function public.claim_fdc_outage_probe() returns boolean
language plpgsql security definer set search_path=public,pg_temp as $$
declare changed boolean;
begin
 if not exists (select 1 from public.jobs j join public.posts p on p.id=j.post_id where j.status='queued' and j.error='fdc: unavailable' and p.deleted_at is null) then
  return false;
 end if;
 insert into public.fdc_outage_state(id) values (true) on conflict (id) do nothing;
 update public.fdc_outage_state
  set last_probe_at=clock_timestamp(), updated_at=clock_timestamp()
  where id and (last_probe_at is null or last_probe_at <= clock_timestamp() - interval '5 minutes')
  returning true into changed;
 return coalesce(changed,false);
end $$;
revoke all on function public.claim_fdc_outage_probe() from public,anon,authenticated;
grant execute on function public.claim_fdc_outage_probe() to service_role;

-- Release waiting outage jobs a few at a time, staggered so the worker stays
-- under USDA's rate limit. Only queued jobs whose last error is the outage mark.
create or replace function public.release_fdc_outage_jobs(p_limit int default 3, p_stagger_seconds int default 20)
returns integer language plpgsql security definer set search_path=public,pg_temp as $$
declare r record; n int:=0; stamp timestamptz:=clock_timestamp();
begin
 if p_limit is null or p_limit<1 or p_limit>50 then raise exception 'Invalid release limit' using errcode='22023'; end if;
 if p_stagger_seconds is null or p_stagger_seconds<0 or p_stagger_seconds>300 then raise exception 'Invalid release stagger' using errcode='22023'; end if;
 for r in select j.id from public.jobs j join public.posts p on p.id=j.post_id
  where j.status='queued' and j.error='fdc: unavailable' and p.deleted_at is null
  and j.run_after>clock_timestamp()+interval '1 minute'
  order by j.created_at,j.id limit p_limit for update of j skip locked
 loop
  update public.jobs set run_after=stamp + make_interval(secs=>n*p_stagger_seconds) where id=r.id;
  n:=n+1;
 end loop;
 return n;
end $$;
revoke all on function public.release_fdc_outage_jobs(int,int) from public,anon,authenticated;
grant execute on function public.release_fdc_outage_jobs(int,int) to service_role;

-- Waiting outage meals: queued outage jobs whose meal is not deleted.
create or replace function public.fdc_outage_waiting_jobs() returns integer
language sql stable security definer set search_path=public,pg_temp as $$
 select count(*)::integer from public.jobs j join public.posts p on p.id=j.post_id
 where j.status='queued' and j.error='fdc: unavailable' and p.deleted_at is null
$$;
revoke all on function public.fdc_outage_waiting_jobs() from public,anon,authenticated;
grant execute on function public.fdc_outage_waiting_jobs() to service_role;

-- One-time recovery of meals that already failed in this outage: posts failed
-- since p_since with the outage failure reason (or the earlier gateway-400 form
-- that showed the busy copy), not deleted, not since corrected or re-posted, and
-- not already recovered. Each job goes back to waiting by the same requeue
-- state the worker's FdcUnavailable path writes, once (payload fdc_recovered).
create or replace function public.recover_fdc_outage_failed_meals(p_since timestamptz, p_requeue_seconds int default 120)
returns integer language plpgsql security definer set search_path=public,pg_temp as $$
declare r record; n int:=0; stamp timestamptz:=clock_timestamp();
begin
 if p_since is null then raise exception 'A start time is required' using errcode='22023'; end if;
 if p_requeue_seconds is null or p_requeue_seconds<0 or p_requeue_seconds>3600 then raise exception 'Invalid recovery delay' using errcode='22023'; end if;
 -- One recovery at a time: an overlapping tick waits, then sees the marker or
 -- the rows, so it can never mark recovered_at while another tick holds rows.
 perform pg_advisory_xact_lock(hashtext('fdc_outage_recovery')::bigint);
 if (select recovered_at from public.fdc_outage_state where id) is not null then return 0; end if;
 for r in
  select p.id as post_id,j.id as job_id,j.finished_at,j.created_at,j.payload
   from public.posts p
   join public.jobs j on j.id=p.active_job_id and j.post_id=p.id
   where p.status='failed'
    and p.fail_reason in ('fdc: unavailable','fdc: search failed with 400.')
    and p.deleted_at is null
    and j.status='error'
    and j.kind in ('analyze','correct','recompute')
    and j.error in ('fdc: unavailable','fdc: search failed with 400.')
    and coalesce(j.finished_at,j.created_at)>=p_since
    and not coalesce((j.payload->>'fdc_recovered')::boolean,false)
    and not exists (select 1 from public.jobs j2 where j2.post_id=p.id and j2.id<>j.id and j2.created_at>coalesce(j.finished_at,j.created_at))
    and not exists (select 1 from public.post_comments c where c.post_id=p.id and c.author='user' and c.created_at>coalesce(j.finished_at,j.created_at))
   order by p.created_at,p.id
   for update of p,j skip locked
 loop
  update public.posts set status='processing',fail_reason='fdc: rate limited' where id=r.post_id;
  update public.jobs
   set status='queued',started_at=null,finished_at=null,error='fdc: unavailable',
    attempts=greatest(attempts-1,0),
    payload=coalesce(payload,'{}'::jsonb)||jsonb_build_object(
     'fdc_first_at',coalesce(payload->>'fdc_first_at',to_char(coalesce(r.finished_at,r.created_at) at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"')),
     'fdc_recovered',true),
    run_after=stamp + make_interval(secs=>p_requeue_seconds + n*30)
   where id=r.job_id;
  n:=n+1;
 end loop;
 update public.fdc_outage_state set recovered_at=coalesce(recovered_at,stamp), updated_at=stamp where id;
 return n;
end $$;
revoke all on function public.recover_fdc_outage_failed_meals(timestamptz,int) from public,anon,authenticated;
grant execute on function public.recover_fdc_outage_failed_meals(timestamptz,int) to service_role;

notify pgrst,'reload schema';
