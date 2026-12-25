-- #1434: apply only after the app of 0208 is live and no job started by the app before it is still running.
-- Pictures and rows already stored are left as they are.
begin;
set local lock_timeout='1s';
set local statement_timeout='10s';
CREATE OR REPLACE FUNCTION public.claim_post_job(p_now timestamp with time zone, p_owned boolean)
 RETURNS jobs
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare candidate public.jobs; skipped uuid[]:=array[]::uuid[]; post_found uuid;
begin
 loop
  select * into candidate from public.jobs j where j.status='queued' and j.run_after<=p_now and not(j.id=any(skipped))
   order by j.priority,j.created_at,j.id limit 1 for update skip locked;
  if not found then return null;end if;
  if candidate.post_id is not null and candidate.kind in ('analyze','correct','recompute','remainder','test_noop','test_throw') then
   select id into post_found from public.posts where id=candidate.post_id for update skip locked;
   if not found then skipped:=array_append(skipped,candidate.id);continue;end if;
   -- Recheck after locking the post: two lanes may have seen no running job.
   if exists(select 1 from public.jobs where post_id=candidate.post_id and status='running' and kind in ('analyze','correct','recompute','remainder','test_noop','test_throw')) then
    skipped:=array_append(skipped,candidate.id);continue;end if;
   update public.posts set active_job_id=case when p_owned then candidate.id else null end,
    status='processing',
    fail_reason=null where id=candidate.post_id;
  end if;
  update public.jobs set status='running',started_at=p_now,finished_at=null,attempts=attempts+1,
   payload=payload||jsonb_build_object('post_ownership',p_owned) where id=candidate.id returning * into candidate;
  return candidate;
 end loop;
end $function$
;

CREATE OR REPLACE FUNCTION public.next_worker_wake()
 RETURNS timestamp with time zone
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
 -- Wait for a slot only while every one is taken.
 select case when min(wake_at) is null then null else greatest(min(wake_at),
  (select case when count(*)>=(select count(*) from public.worker_lease) then min(expires_at) end from public.worker_lease where expires_at>clock_timestamp())) end from (
  select greatest(j.run_after,coalesce((select max(coalesce(r.started_at,r.created_at)+interval '360 seconds')
   from public.jobs r where r.post_id=j.post_id and r.status='running'
    and r.kind in ('analyze','correct','recompute','remainder','test_noop','test_throw')),j.run_after)) as wake_at
   from public.jobs j where j.status='queued'
  union all
  select coalesce(started_at,created_at)+interval '360 seconds' from public.jobs where status='running'
  union all
  select coalesce((select last_probe_at from public.fdc_outage_state where id) + interval '5 minutes', now())
   where exists (select 1 from public.jobs j join public.posts p on p.id=j.post_id where j.status='queued' and j.error='fdc: unavailable' and p.deleted_at is null)
 ) wakes
$function$
;

CREATE OR REPLACE FUNCTION public.post_work_matches(p_post_id uuid, p_job_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
 select coalesce((select case when p_job_id is not null then exists(
  select 1 from public.jobs j where j.id=p_job_id and j.post_id=p.id and j.status='running' and j.kind in ('analyze','correct','recompute','remainder','test_noop','test_throw')
  and (p.active_job_id=p_job_id or (p.active_job_id is null and not coalesce((j.payload->>'post_ownership')::boolean,false))))
 else p.active_job_id is null and (p.status='ready' or exists(select 1 from public.jobs j where j.post_id=p.id and j.status='running'
  and j.kind in ('analyze','correct','recompute','remainder','test_noop','test_throw') and not coalesce((j.payload->>'post_ownership')::boolean,false))) end
 from public.posts p where p.id=p_post_id),false)
$function$
;

CREATE OR REPLACE FUNCTION public.fail_job(p_job_id uuid, p_message text, p_retriable boolean)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare v_job public.jobs; owns boolean; initial_post_id uuid;
begin
 -- Match discard/edit/publication lock order: post before job. A discard may
 -- delete the job while this waits; that is already a terminal outcome.
 select post_id into initial_post_id from public.jobs where id=p_job_id;
 if not found then return;end if;
 if initial_post_id is not null then perform 1 from public.posts where id=initial_post_id for update;end if;
 select * into v_job from public.jobs where id=p_job_id for update;
 if not found then return;end if;
 if v_job.post_id is distinct from initial_post_id then raise exception 'Job post changed' using errcode='PT409';end if;
 if v_job.status<>'running' then raise exception 'fail_job requires a running job';end if;
 owns:=public.post_work_matches(v_job.post_id,case when coalesce((v_job.payload->>'post_ownership')::boolean,false) then v_job.id else null end);
 if not p_retriable or v_job.attempts>=3 then
  update public.jobs set status='error',finished_at=clock_timestamp(),error=p_message where id=p_job_id;
  if owns then
   update public.posts set status='failed',fail_reason=split_part(p_message,E'\n',1) where id=v_job.post_id;
  end if;
 else
  update public.jobs set status='queued',finished_at=null,error=p_message,
   run_after=clock_timestamp()+interval '30 seconds'*power(2,v_job.attempts-1) where id=p_job_id;
 end if;
end $function$
;

CREATE OR REPLACE FUNCTION public.requeue_rate_limited_job(p_job_id uuid, p_retry_at timestamp with time zone, p_message text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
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
 if owns then
  -- #1920: the worker passes 'fdc: unavailable' while USDA is down; a real 429
  -- keeps its message. The stored reason tells the two apart on the card and rings.
  update public.posts set fail_reason = case when p_message = 'fdc: unavailable' then 'fdc: outage waiting' else 'fdc: rate limited' end where id = current_job.post_id;
 end if;
 update public.jobs
  set status = 'queued', started_at = null, finished_at = null, error = p_message,
   attempts = greatest(attempts - 1, 0), run_after = greatest(p_retry_at, clock_timestamp() + interval '1 second')
  where id = p_job_id;
end $function$
;

drop function public.publish_results_card(uuid,text,text,integer,uuid);
notify pgrst,'reload schema';
commit;
