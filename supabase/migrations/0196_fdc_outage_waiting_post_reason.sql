-- #1920 (Round 107 §4-§6): tell a USDA outage wait from a real 429 on the meal,
-- and move meals already waiting in the outage to the new reason.
begin;
set local lock_timeout = '1s';
set local statement_timeout = '30s';

create or replace function public.requeue_rate_limited_job(p_job_id uuid, p_retry_at timestamptz, p_message text)
returns void
language plpgsql
security definer
set search_path to public, pg_temp
as $function$
declare current_job public.jobs; initial_post_id uuid; owns boolean;
begin
 if p_retry_at is null then raise exception 'A retry time is required'; end if;
 select post_id into initial_post_id from public.jobs where id = p_job_id;
 if not found then return; end if;
 if initial_post_id is not null then perform 1 from public.posts where id = initial_post_id for update; end if;
 select * into current_job from public.jobs where id = p_job_id for update;
 if not found then return; end if;
 if current_job.post_id is distinct from initial_post_id then raise exception 'Job post changed' using errcode = 'PT409'; end if;
 if current_job.status <> 'running' then raise exception 'Requeue requires a running job'; end if;
 owns := public.post_work_matches(current_job.post_id, case when coalesce((current_job.payload->>'post_ownership')::boolean, false) then current_job.id else null end);
 if current_job.post_id is not null and not owns then
  update public.jobs set status = 'finished', finished_at = clock_timestamp(), error = 'Superseded rate-limited job' where id = p_job_id;
  return;
 end if;
 if owns and current_job.kind <> 'card_backfill' then
  -- #1920: the worker passes 'fdc: unavailable' while USDA is down; a real 429
  -- keeps its message. The stored reason tells the two apart on the card and rings.
  update public.posts set fail_reason = case when p_message = 'fdc: unavailable' then 'fdc: outage waiting' else 'fdc: rate limited' end where id = current_job.post_id;
 end if;
 update public.jobs
  set status = 'queued', started_at = null, finished_at = null, error = p_message,
   attempts = greatest(attempts - 1, 0), run_after = greatest(p_retry_at, clock_timestamp() + interval '1 second')
  where id = p_job_id;
end $function$;

create or replace function public.recover_fdc_outage_failed_meals(p_since timestamptz, p_requeue_seconds int default 120)
returns integer language plpgsql security definer set search_path=public,pg_temp as $$
declare r record; n int:=0; stamp timestamptz:=clock_timestamp();
begin
 if p_since is null then raise exception 'A start time is required' using errcode='22023'; end if;
 if p_requeue_seconds is null or p_requeue_seconds<0 or p_requeue_seconds>3600 then raise exception 'Invalid recovery delay' using errcode='22023'; end if;
 perform pg_advisory_xact_lock(hashtext('fdc_outage_recovery')::bigint);
 if (select recovered_at from public.fdc_outage_state where id) is not null then return 0; end if;
 -- Case A: the active job itself failed from the outage.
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
    and not exists (select 1 from public.jobs j2 where j2.post_id=p.id and j2.id<>j.id
       and j2.created_at>coalesce(j.finished_at,j.created_at)
       and not (j2.kind='correct' and j2.status='error' and j2.error='Initial meal analysis has not completed. Retry the meal analysis first.'))
    and not exists (select 1 from public.post_comments c where c.post_id=p.id and c.author='user' and c.created_at>coalesce(j.finished_at,j.created_at))
   order by p.created_at,p.id
   for update of p,j
 loop
  update public.posts set status='processing',fail_reason='fdc: outage waiting' where id=r.post_id;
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
 -- Case B: the active job is the correct job that failed because initial
 -- analysis had not completed; its latest analyze job failed from the outage.
 for r in
  select p.id as post_id,a.id as job_id,a.finished_at,a.created_at,a.payload
   from public.posts p
   join public.jobs j on j.id=p.active_job_id and j.post_id=p.id
   join lateral (select x.* from public.jobs x where x.post_id=p.id and x.kind='analyze'
     order by x.created_at desc,x.id desc limit 1) a on true
   where p.status='failed'
    and p.deleted_at is null
    and p.fail_reason='Initial meal analysis has not completed. Retry the meal analysis first.'
    and j.status='error' and j.kind='correct'
    and j.error='Initial meal analysis has not completed. Retry the meal analysis first.'
    and a.status='error' and a.error in ('fdc: unavailable','fdc: search failed with 400.')
    and coalesce(a.finished_at,a.created_at)>=p_since
    and a.created_at<=j.created_at
    and not coalesce((a.payload->>'fdc_recovered')::boolean,false)
    and not exists (select 1 from public.jobs j2 where j2.post_id=p.id and j2.id<>a.id and j2.id<>j.id
       and j2.created_at>coalesce(a.finished_at,a.created_at)
       and not (j2.kind='correct' and j2.status='error' and j2.error='Initial meal analysis has not completed. Retry the meal analysis first.'))
    and not exists (select 1 from public.jobs j3 where j3.post_id=p.id and j3.kind='correct'
       and j3.status='finished' and j3.created_at>coalesce(a.finished_at,a.created_at))
   order by p.created_at,p.id
   for update of p
 loop
  update public.posts set status='processing',fail_reason='fdc: outage waiting',active_job_id=r.job_id where id=r.post_id;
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

-- One-time backfill: waiting meals whose job was requeued by the outage path
-- move to the outage reason; a real 429 keeps 'fdc: rate limited'.
update public.posts p
 set fail_reason = 'fdc: outage waiting'
 from public.jobs j
 where j.id = p.active_job_id and j.post_id = p.id
  and p.deleted_at is null
  and p.fail_reason = 'fdc: rate limited'
  and p.status in ('queued', 'processing')
  and j.status = 'queued'
  and j.error = 'fdc: unavailable'
  and (
   case when jsonb_typeof(j.payload->'fdc_outage_requeues') = 'number'
    then (j.payload->>'fdc_outage_requeues')::numeric > 0 else false end
   or case when jsonb_typeof(j.payload->'fdc_recovered') = 'boolean'
    then (j.payload->>'fdc_recovered')::boolean else false end
  );

notify pgrst, 'reload schema';
commit;
