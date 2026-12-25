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
  if candidate.post_id is not null and candidate.kind in ('analyze','correct','recompute','remainder','card_backfill','test_noop','test_throw') then
   select id into post_found from public.posts where id=candidate.post_id for update skip locked;
   if not found then skipped:=array_append(skipped,candidate.id);continue;end if;
   -- Primary work regenerates its card on completion. Retire obsolete backfill
   -- instead of leaving a due, permanently ineligible job waking the worker.
   if candidate.kind='card_backfill' and (not exists(select 1 from public.posts where id=candidate.post_id and status='ready') or exists(select 1 from public.jobs where post_id=candidate.post_id and kind in ('analyze','correct','recompute','remainder') and status in ('queued','running'))) then
    update public.jobs set status='finished',finished_at=p_now,error=null,
     payload=payload||jsonb_build_object('skipped_reason','superseded by current meal state') where id=candidate.id;
    continue;end if;
   -- Recheck after locking the post: two lanes may have seen no running job.
   if exists(select 1 from public.jobs where post_id=candidate.post_id and status='running' and kind in ('analyze','correct','recompute','remainder','card_backfill','test_noop','test_throw')) then
    skipped:=array_append(skipped,candidate.id);continue;end if;
   update public.posts set active_job_id=case when p_owned then candidate.id else null end,
    status=case when candidate.kind='card_backfill' then status else 'processing' end,
    fail_reason=case when candidate.kind='card_backfill' then fail_reason else null end where id=candidate.post_id;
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
    and r.kind in ('analyze','correct','recompute','remainder','card_backfill','test_noop','test_throw')),j.run_after)) as wake_at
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
  select 1 from public.jobs j where j.id=p_job_id and j.post_id=p.id and j.status='running' and j.kind in ('analyze','correct','recompute','remainder','card_backfill','test_noop','test_throw')
  and (p.active_job_id=p_job_id or (p.active_job_id is null and not coalesce((j.payload->>'post_ownership')::boolean,false))))
 else p.active_job_id is null and (p.status='ready' or exists(select 1 from public.jobs j where j.post_id=p.id and j.status='running'
  and j.kind in ('analyze','correct','recompute','remainder','card_backfill','test_noop','test_throw') and not coalesce((j.payload->>'post_ownership')::boolean,false))) end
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
  if owns and v_job.kind<>'card_backfill' then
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
 if owns and current_job.kind <> 'card_backfill' then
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
CREATE OR REPLACE FUNCTION public.publish_results_card(p_post_id uuid, p_fingerprint text, p_storage_path text, p_size integer, p_job_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare v_snapshot jsonb; v_old text; v_position integer; v_owner uuid; v_status text; v_question jsonb; v_question_sequence bigint;
begin
  select user_id,status,needs_input into v_owner,v_status,v_question from public.posts where id = p_post_id for update;
  if not found or v_status in ('failed','needs_input') then return jsonb_build_object('published', false); end if;
  if not public.post_work_matches(p_post_id,p_job_id) then
    return jsonb_build_object('published', false);
  end if;
  if exists (
    select 1 from public.jobs where post_id=p_post_id and kind='correct' and status in ('queued','running')
      and not coalesce((payload->>'correction_applied')::boolean,false)
  ) then
    update public.posts set status=case when status in ('processing','needs_input') then status else 'queued' end where id=p_post_id;
    return jsonb_build_object('published', false);
  end if;
  if v_question is not null then
    select coalesce(max((payload->>'correction_sequence')::bigint),0) into v_question_sequence
      from public.jobs where post_id=p_post_id and kind='correct' and payload->>'needs_input_question'='true';
    -- Initial questions precede correction sequence one. An actual later answer
    -- remains resolved if a successor recompute must finish card publication.
    -- The current job's execution ownership was checked separately above.
    if not exists(select 1 from public.jobs where post_id=p_post_id and kind='correct'
      and payload->>'correction_applied'='true' and not coalesce((payload->>'needs_input_question')::boolean,false)
      and (payload->>'correction_sequence')::bigint>v_question_sequence) then
      update public.posts set status='needs_input' where id=p_post_id;
      return jsonb_build_object('published',false);
    end if;
  end if;
  v_snapshot := public.results_card_snapshot(p_post_id);
  if v_snapshot->>'fingerprint' is distinct from p_fingerprint or exists (
    select 1 from jsonb_array_elements(v_snapshot->'items') e where e->'nutrition' = 'null'::jsonb
  ) then return jsonb_build_object('published', false); end if;
  if p_storage_path not like v_owner::text || '/' || p_post_id::text || '/cards/%/card.png' or p_size <> 1080 then
    raise exception 'Invalid card path or dimensions';
  end if;
  select storage_path into v_old from public.post_media where post_id = p_post_id and kind = 'card';
  select coalesce(max(position) + 1, 0) into v_position from public.post_media where post_id = p_post_id and kind = 'photo';
  insert into public.post_media(post_id, kind, storage_path, position, width, height)
  values(p_post_id, 'card', p_storage_path, v_position, p_size, p_size)
  on conflict(post_id) where kind = 'card' do update set storage_path = excluded.storage_path,
    position = excluded.position, width = excluded.width, height = excluded.height;
  update public.posts set status = 'ready', fail_reason = null, needs_input = null where id = p_post_id;
  if v_old is not null and v_old !~ ('^'||v_owner::text||'/'||p_post_id::text||'/cards/[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}/card[.]png$') then
    v_old:=null;
  end if;
  return jsonb_build_object('published', true, 'old_path', v_old);
end;
$function$
;

revoke all on function public.publish_results_card(uuid,text,text,integer,uuid) from public,anon,authenticated;
grant execute on function public.publish_results_card(uuid,text,text,integer,uuid) to service_role;
notify pgrst,'reload schema';
commit;
