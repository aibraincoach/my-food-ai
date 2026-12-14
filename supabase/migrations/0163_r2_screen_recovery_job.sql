-- #1486 screen-only worker repair. Keep the ordinary ownership and hold checks.
begin;
set local lock_timeout='1s';
set local statement_timeout='5s';

create or replace function public.record_photo_screen(p_post uuid,p_job uuid,p_expected jsonb,p_verdict text)
returns boolean language plpgsql security definer set search_path=public,pg_temp as $$
declare proposed integer;matched integer; job_kind text; job_payload jsonb;
begin
 perform 1 from public.posts where id=p_post and deleted_at is null for update;
 if not found then return false;end if;
 select kind,payload into job_kind,job_payload from public.jobs where id=p_job and post_id=p_post and status='running' for update;
 if not found or (job_kind<>'screen_recovery' and not public.post_work_matches(p_post,p_job)) then
  raise exception 'Screening job no longer owns meal' using errcode='PT409';end if;
 if jsonb_typeof(p_expected) is distinct from 'array' or jsonb_array_length(p_expected)>8 then
  raise exception 'Invalid screening snapshot' using errcode='22023';end if;
 select count(*),count(distinct e->>'media_id') into proposed,matched from jsonb_array_elements(p_expected)e;
 if proposed<>matched or exists(select 1 from jsonb_array_elements(p_expected)e
  where jsonb_typeof(e) is distinct from 'object' or not(e ?& array['media_id','generation']))then
  raise exception 'Invalid screening snapshot' using errcode='22023';end if;
 select count(*) into matched from public.post_photo_screens s
 join public.post_media m on m.id=s.media_id and m.post_id=s.post_id and m.kind='photo'
 join jsonb_array_elements(p_expected)e on s.media_id=(e->>'media_id')::uuid
  and s.generation=(e->>'generation')::uuid where s.post_id=p_post;
 if matched<>proposed then return false;end if;
 if job_kind='screen_recovery' then
  if proposed=0 then raise exception 'Empty screen recovery snapshot' using errcode='22023';end if;
  if exists(select 1 from public.posts p join public.jobs j on j.id=p.active_job_id
      where p.id=p_post and j.status in ('queued','running'))
    or exists(select 1 from public.jobs j where j.post_id=p_post and j.id<>p_job and j.status in ('queued','running'))
    or exists(select 1 from public.photo_screen_decisions d where d.post_id=p_post)
    or jsonb_typeof(job_payload->'photos') is distinct from 'array'
    or not (job_payload->'photos' @> p_expected)
    or exists(
      select 1 from jsonb_array_elements(p_expected)e
      join public.post_photo_screens s on s.media_id=(e->>'media_id')::uuid
      join public.post_media m on m.id=s.media_id
      where s.verdict<>'pending' or s.released or s.decided_at is not null or s.source_sha256 is not null
        or not exists(select 1 from public.media_r2_copy c where c.path=m.storage_path and c.sha256=e->>'sha256')
    ) then return false;end if;
 end if;
 update public.post_photo_screens s set verdict=case when p_verdict in
  ('none','sexual','nudity','minor_sexual_or_abusive','violence','unknown') then p_verdict else 'unknown' end,
  source_sha256=case when e->>'sha256' ~ '^[a-f0-9]{64}$' then e->>'sha256' else null end,
  decided_at=clock_timestamp()
 from jsonb_array_elements(p_expected)e where s.post_id=p_post
  and s.media_id=(e->>'media_id')::uuid and s.generation=(e->>'generation')::uuid
  -- Owner release has precedence for this exact generation. Media replacement
  -- resets it through admission; a worker never clears an owner's decision.
  and not s.released
  -- A later model answer cannot release a confirmed flag, even when the
  -- generation and input digest are identical. Only the audited owner path
  -- may release it; admission/content invalidation creates a new generation.
  and s.verdict not in ('sexual','nudity','minor_sexual_or_abusive','violence');
 return true;
end $$;
commit;
