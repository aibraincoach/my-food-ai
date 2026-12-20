-- #1906 follow-up: also recover an outage-failed meal whose active job is the
-- correct job that failed with "Initial meal analysis has not completed.
-- Retry the meal analysis first." while its latest analyze job failed from the
-- USDA outage. The failed correct job no longer counts as a newer job; a real
-- finished correction after the failure still keeps the meal untouched.
-- Only the analyze job is requeued: when analysis succeeds, the existing
-- resume_comments_after_initial_analysis trigger queues the correct job and the
-- pending person comment is applied once.
-- The one-time recovery marker is reset so recovery runs once more.
-- The outage wait window (7 days) lives in src/lib/worker/drain.ts (FDC_OUTAGE_WINDOW_MS);
-- SQL keeps no copy of it.
begin;
set local lock_timeout='1s';
set local statement_timeout='5s';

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
  update public.posts set status='processing',fail_reason='fdc: rate limited',active_job_id=r.job_id where id=r.post_id;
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

-- A comment on a meal still waiting out the outage keeps the meal waiting: the
-- analysis is not finished, so a correction job has nothing to run against and
-- would fail. The analysis trigger queues it when the analysis succeeds.
create or replace function public.append_post_comment(p_post_id uuid,p_user_id uuid,p_text text)
returns public.post_comments language plpgsql security definer set search_path=public,pg_temp as $$
declare result public.post_comments;
begin
 perform 1 from public.posts where id=p_post_id and user_id=p_user_id for update;
 if not found then raise exception 'Post not found' using errcode='42501'; end if;
 if p_text is null or length(btrim(p_text))=0 or length(p_text)>4000 then raise exception 'Invalid comment' using errcode='22023'; end if;
 insert into public.post_comments(post_id,author,body) values(p_post_id,'user',btrim(p_text)) returning * into result;
 -- #1906 follow-up: while initial analysis waits out a USDA outage, leave the
 -- meal waiting; resume_comments_after_initial_analysis takes it from here.
 if (select analysis_initialized_at is null from public.posts where id=p_post_id)
  and exists (select 1 from public.jobs j where j.post_id=p_post_id and j.kind='analyze'
    and j.status in ('queued','running') and j.error='fdc: unavailable') then
  return result;
 end if;
 insert into public.jobs(post_id,kind,priority,status)
 select p_post_id,'correct',100,'queued' where not exists (
  select 1 from public.jobs where post_id=p_post_id and kind='correct' and
   (status='queued' or (status='running' and not coalesce((payload->>'correction_applied')::boolean,false)))
 );
 update public.posts set status='queued',fail_reason=null where id=p_post_id;
 return result;
end $$;
revoke all on function public.append_post_comment(uuid,uuid,text) from public,anon;
grant execute on function public.append_post_comment(uuid,uuid,text) to service_role;

-- Run the recovery once more for meals missed in the deploy gap and this case.
update public.fdc_outage_state set recovered_at=null where id;

notify pgrst,'reload schema';
commit;
