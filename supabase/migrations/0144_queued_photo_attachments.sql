-- The upload transaction publishes media and enqueues analysis atomically.
-- Deploy only with worker support for the per-claim photo fence.
begin;
set local lock_timeout='1s';
set local statement_timeout='5s';

alter table public.post_media add column attachment_added_at timestamptz,
  add column attachment_analysis_failed boolean not null default false;

create function public.meal_attachment_photo_limit() returns integer
language sql immutable set search_path=public,pg_temp as $$ select 100 $$;
revoke all on function public.meal_attachment_photo_limit() from public,anon,authenticated;

create or replace function public.prepare_post_photo_attachment(p_post_id uuid,p_user_id uuid,p_stage_path text,p_not_eaten boolean)
returns public.post_photo_attachments language plpgsql security definer set search_path=public,pg_temp as $$
declare row public.post_photo_attachments; pos integer; cleanup uuid; stage_cleanup public.jobs;
begin
 perform 1 from public.posts where id=p_post_id and user_id=p_user_id and deleted_at is null for update;
 if not found then raise exception 'Post not found' using errcode='42501';end if;
 -- #684: only drinks typed in the drink sheet are fixed when posted (0029). A drink or a caffeine row that the
 -- meal's own foods produce is rebuilt from them, so a leftovers photo may change it.
 if exists(select 1 from public.intake_logs where post_id=p_post_id and source='sheet') then raise exception 'Drink amounts were recorded when posted' using errcode='55000';end if;
 select * into row from public.post_photo_attachments where stage_path=p_stage_path for update;
 if found then
  if row.post_id<>p_post_id or row.user_id<>p_user_id or row.not_eaten<>p_not_eaten then raise exception 'Photo already claimed' using errcode='22023';end if;
  return row;
 end if;
 if p_not_eaten is null then raise exception 'Photo type required' using errcode='22023';end if;
 if p_stage_path !~ ('^'||p_user_id::text||'/[0-9a-f-]{36}/0[.]jpg$') then raise exception 'Invalid staged photo' using errcode='22023';end if;
 select * into stage_cleanup from public.jobs where kind='media_cleanup' and payload->>'owner_id'=p_user_id::text and payload->>'deleted_post_id'=split_part(p_stage_path,'/',2) for update;
 if not found or stage_cleanup.status<>'queued' or stage_cleanup.run_after<=clock_timestamp() then raise exception 'Photo stage expired' using errcode='22023';end if;
 if not exists(select 1 from storage.objects where bucket_id='media' and name=p_stage_path) or not exists(select 1 from storage.objects where bucket_id='media' and name=replace(p_stage_path,'.jpg','.feed.jpg')) then raise exception 'Photo upload incomplete' using errcode='22023';end if;
 if (
  (select count(*) from public.post_media where post_id=p_post_id and kind='photo') +
  (select count(*) from public.post_photo_attachments a join public.jobs cleanup_job on cleanup_job.id=a.cleanup_job_id
    where a.post_id=p_post_id and a.media_id is null and cleanup_job.status='queued' and cleanup_job.run_after>clock_timestamp())
 )>=public.meal_attachment_photo_limit() then raise exception 'Meal photo limit reached' using errcode='22023';end if;
 select coalesce(max(position),-1)+1 into pos from (select position from public.post_media where post_id=p_post_id and kind='photo' union all select position from public.post_photo_attachments where post_id=p_post_id) positions;
 insert into public.post_photo_attachments(post_id,user_id,stage_path,target_path,position,not_eaten)
 values(p_post_id,p_user_id,p_stage_path,p_user_id::text||'/'||p_post_id::text||'/'||pos::text||'.jpg',pos,p_not_eaten) returning * into row;
 insert into public.jobs(post_id,kind,priority,status,run_after,payload) values(null,'media_cleanup',200,'queued',now()+interval '3 hours',jsonb_build_object('owner_id',p_user_id,'deleted_post_id',p_post_id,'paths',jsonb_build_array(row.target_path,replace(row.target_path,'.jpg','.feed.jpg')),'exact',true,'attachment_id',row.id)) returning id into cleanup;
 update public.post_photo_attachments set cleanup_job_id=cleanup where id=row.id returning * into row;
 return row;
end $$;

create or replace function public.complete_post_photo_attachment(p_id uuid,p_user_id uuid,p_width integer,p_height integer)
returns uuid language plpgsql security definer set search_path=public,pg_temp as $$
declare row public.post_photo_attachments; photo uuid; cleanup public.jobs; queued_at timestamptz;
begin
 select * into row from public.post_photo_attachments where id=p_id and user_id=p_user_id;
 if not found then raise exception 'Photo not found' using errcode='42501';end if;
 perform 1 from public.posts where id=row.post_id and user_id=p_user_id and deleted_at is null for update;
 if not found then raise exception 'Post not found' using errcode='42501';end if;
 select * into row from public.post_photo_attachments where id=p_id for update;
 if row.media_id is not null then return row.media_id;end if;
 select * into cleanup from public.jobs where id=row.cleanup_job_id for update;
 if not found or cleanup.status<>'queued' or cleanup.run_after<=clock_timestamp() then raise exception 'Photo stage expired' using errcode='22023';end if;
 if p_width is null or p_height is null or p_width not between 1 and 4096 or p_height not between 1 and 4096 then raise exception 'Invalid photo dimensions' using errcode='22023';end if;
 if not exists(select 1 from storage.objects where bucket_id='media' and name=row.target_path) or not exists(select 1 from storage.objects where bucket_id='media' and name=replace(row.target_path,'.jpg','.feed.jpg')) then raise exception 'Photo upload incomplete' using errcode='22023';end if;
 if (select count(*) from public.post_media where post_id=row.post_id and kind='photo') >=public.meal_attachment_photo_limit() then raise exception 'Meal photo limit reached' using errcode='22023';end if;
 update public.post_media set position=greatest(position,row.position)+1 where post_id=row.post_id and kind='card';
 select greatest(clock_timestamp(),max(attachment_added_at)+interval '1 microsecond') into queued_at
 from public.post_media where post_id=row.post_id;
 insert into public.post_media(post_id,storage_path,position,width,height,kind,not_eaten,attachment_added_at)
 values(row.post_id,row.target_path,row.position,p_width,p_height,'photo',row.not_eaten,queued_at) returning id into photo;
 update public.post_photo_attachments set media_id=photo where id=p_id;
 update public.posts set status='processing',fail_reason=null where id=row.post_id;
 insert into public.jobs(post_id,kind,priority,status,payload,created_at)
 values(row.post_id,case when row.not_eaten then 'remainder' else 'correct' end,100,'queued',
  jsonb_build_object('attachment_photo_id',photo,'attachment_position',row.position) ||
  case when row.not_eaten then jsonb_build_object('remainder_photo_id',photo)
       else jsonb_build_object('photo_added',true,'added_media_id',photo) end,queued_at);
 return photo;
end $$;

-- True while the meal's latest applied correction is a question about specific
-- photos: a reply to it is read with those photos, ahead of queued attachments.
create function public.photo_question_open(p_post_id uuid) returns boolean
language sql stable security definer set search_path=public,pg_temp as $$
  select coalesce((select payload->>'needs_input_question'='true'
      and jsonb_array_length(coalesce(payload->'question_photo_ids','[]'::jsonb))>0
    from public.jobs where post_id=p_post_id and kind='correct' and payload->>'correction_applied'='true'
    order by (payload->>'correction_sequence')::bigint desc,finished_at desc nulls last limit 1),false)
$$;
revoke all on function public.photo_question_open(uuid) from public,anon,authenticated;

create or replace function public.claim_post_job(p_now timestamptz,p_owned boolean) returns public.jobs
language plpgsql security definer set search_path=public,pg_temp as $$
declare candidate public.jobs; skipped uuid[]:=array[]::uuid[]; blocked_posts uuid[]:=array[]::uuid[]; post_found uuid; photo_cutoff timestamptz; reply_first boolean;
begin
 loop
  -- A post that is locked or already running blocks all of its jobs: skip the
  -- post once, not each of its (up to 100) queued attachments.
  select * into candidate from public.jobs j where j.status='queued' and j.run_after<=p_now and not(j.id=any(skipped))
   and not(j.kind in ('analyze','correct','recompute','remainder','card_backfill','test_noop','test_throw')
     and coalesce(j.post_id=any(blocked_posts),false))
   order by j.priority,j.created_at,j.id limit 1 for update skip locked;
  if not found then return null;end if;
  photo_cutoff:=null;
  if candidate.post_id is not null and candidate.kind in ('analyze','correct','recompute','remainder','card_backfill','test_noop','test_throw') then
   select id into post_found from public.posts where id=candidate.post_id for update skip locked;
   if not found then blocked_posts:=array_append(blocked_posts,candidate.post_id);continue;end if;
   -- Primary work regenerates its card on completion. Retire obsolete backfill
   -- instead of leaving a due, permanently ineligible job waking the worker.
   if candidate.kind='card_backfill' and (not exists(select 1 from public.posts where id=candidate.post_id and status='ready') or exists(select 1 from public.jobs where post_id=candidate.post_id and kind in ('analyze','correct','recompute','remainder') and status in ('queued','running')
     and payload->>'reason' is distinct from 'photo_screen')) then
    update public.jobs set status='finished',finished_at=p_now,error=null,
     payload=payload||jsonb_build_object('skipped_reason','superseded by current meal state') where id=candidate.id;
    continue;end if;
   -- Recheck after locking the post: two lanes may have seen no running job.
   if exists(select 1 from public.jobs where post_id=candidate.post_id and status='running' and kind in ('analyze','correct','recompute','remainder','card_backfill','test_noop','test_throw')) then
    blocked_posts:=array_append(blocked_posts,candidate.post_id);continue;end if;
   if candidate.kind in ('analyze','correct','recompute','remainder') then
    -- A delayed earlier attachment retains its place in this meal's queue,
    -- except that a reply to an open photo question goes ahead of queued
    -- attachments (never ahead of earlier primary work) and is read against
    -- the meal the question was asked about.
    reply_first:=candidate.kind='correct' and not(candidate.payload ? 'attachment_position')
      and public.photo_question_open(candidate.post_id);
    if exists(select 1 from public.jobs earlier
      where earlier.post_id=candidate.post_id and earlier.kind in ('analyze','correct','recompute','remainder')
        and earlier.status='queued' and (earlier.created_at,earlier.id)<(candidate.created_at,candidate.id)
        -- A screen-only recompute does no meal work: nothing waits behind it.
        and earlier.payload->>'reason' is distinct from 'photo_screen'
        and (earlier.payload ? 'attachment_position' or candidate.payload ? 'attachment_position')
        and not(reply_first and earlier.payload ? 'attachment_position')) then
      skipped:=array_append(skipped,candidate.id);continue;
    end if;
    if candidate.payload ? 'attachment_position' and public.photo_question_open(candidate.post_id)
      and exists(select 1 from public.jobs reply where reply.post_id=candidate.post_id and reply.kind='correct'
        and reply.status='queued' and not(reply.payload ? 'attachment_position')) then
      skipped:=array_append(skipped,candidate.id);continue;
    end if;
    photo_cutoff:=candidate.created_at;
   end if;
   update public.posts set active_job_id=case when p_owned then candidate.id else null end,
    status=case when candidate.kind='card_backfill' or candidate.payload->>'reason'='photo_screen' then status else 'processing' end,
    fail_reason=case when candidate.kind='card_backfill' or candidate.payload->>'reason'='photo_screen' then fail_reason else null end where id=candidate.post_id;
  end if;
  update public.jobs set status='running',started_at=p_now,finished_at=null,attempts=attempts+1,
   payload=payload||jsonb_build_object('post_ownership',p_owned)||case when photo_cutoff is null then '{}'::jsonb else jsonb_build_object('photo_cutoff_at',photo_cutoff) end where id=candidate.id returning * into candidate;
  if candidate.payload ? 'attachment_quota_since' and
      p_now >= (candidate.payload->>'attachment_quota_since')::timestamptz + interval '60 minutes' then
   -- The quota window was this job's retry budget: spend it, so fail_job ends
   -- the job now and records the failure as retriable (the photo stays pending).
   update public.jobs set attempts=greatest(attempts,3) where id=candidate.id;
   perform public.fail_job(candidate.id,'quota_exhausted',true);
   continue;
  end if;
  return candidate;
 end loop;
end $$;

create or replace function public.requeue_rate_limited_job(p_job_id uuid,p_retry_at timestamptz,p_message text) returns void
language plpgsql security definer set search_path=public,pg_temp as $$
declare current_job public.jobs; initial_post_id uuid; owns boolean;
 quota_since timestamptz; defer_until timestamptz; current_time_at timestamptz;
begin
 if p_retry_at is null then raise exception 'A retry time is required';end if;
 select post_id into initial_post_id from public.jobs where id=p_job_id;
 if not found then return;end if;
 if initial_post_id is not null then perform 1 from public.posts where id=initial_post_id for update;end if;
 select * into current_job from public.jobs where id=p_job_id for update;
 if not found then return;end if;
 if current_job.post_id is distinct from initial_post_id then raise exception 'Job post changed' using errcode='PT409';end if;
 if current_job.status<>'running' then raise exception 'Requeue requires a running job';end if;
 owns:=public.post_work_matches(current_job.post_id,case when coalesce((current_job.payload->>'post_ownership')::boolean,false) then current_job.id else null end);
 if current_job.post_id is not null and not owns then
  update public.jobs set status='finished',finished_at=clock_timestamp(),error='Superseded rate-limited job' where id=p_job_id;
  return;
 end if;
 current_time_at:=clock_timestamp();
 defer_until:=greatest(p_retry_at,current_time_at+interval '1 second');
 if current_job.payload ? 'attachment_photo_id' then
  quota_since:=coalesce((current_job.payload->>'attachment_quota_since')::timestamptz,current_time_at);
  if current_time_at >= quota_since+interval '60 minutes' then
   update public.jobs set attempts=greatest(attempts,3) where id=p_job_id;
   perform public.fail_job(p_job_id,'quota_exhausted',true);
   return;
  end if;
  -- Reaching this time before Retry-After expires ends the job without a provider call.
  defer_until:=least(defer_until,quota_since+interval '60 minutes');
  current_job.payload:=current_job.payload||jsonb_build_object('attachment_quota_since',quota_since);
 end if;
 if owns and current_job.kind<>'card_backfill' then
  update public.posts set fail_reason='fdc: rate limited' where id=current_job.post_id;
 end if;
 update public.jobs set status='queued',started_at=null,finished_at=null,error=p_message,
  attempts=greatest(attempts-1,0),run_after=defer_until,payload=current_job.payload where id=p_job_id;
end $$;


-- An owner's message always has a correct job of its own to read it: queued or
-- claimed attachment jobs don't count, because a reply to a photo question must
-- be read with the questioned photos (claim_post_job runs it ahead of queued attachments).
create or replace function public.append_post_comment(p_post_id uuid,p_user_id uuid,p_text text)
returns public.post_comments language plpgsql security definer set search_path=public,pg_temp as $$
declare result public.post_comments;
begin
 perform 1 from public.posts where id=p_post_id and user_id=p_user_id for update;
 if not found then raise exception 'Post not found' using errcode='42501'; end if;
 if p_text is null or length(btrim(p_text))=0 or length(p_text)>4000 then raise exception 'Invalid comment' using errcode='22023'; end if;
 insert into public.post_comments(post_id,author,body) values(p_post_id,'user',btrim(p_text)) returning * into result;
 -- clock_timestamp(), as attachment jobs use: a reply that waited on the meal
 -- lock never sorts before an attachment that committed first.
 insert into public.jobs(post_id,kind,priority,status,created_at)
 select p_post_id,'correct',100,'queued',clock_timestamp() where not exists (
  select 1 from public.jobs where post_id=p_post_id and kind='correct' and not(payload ? 'attachment_position') and
   (status='queued' or (status='running' and not coalesce((payload->>'correction_applied')::boolean,false)))
 );
 update public.posts set status='queued',fail_reason=null where id=p_post_id;
 return result;
end;
$$;
revoke all on function public.append_post_comment(uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.append_post_comment(uuid,uuid,text) to service_role;

-- Queued work per meal: has_queued_attachments on every post status change,
-- and claim_post_job's check for an earlier queued job, in (created_at, id) order.
create index jobs_queued_post on public.jobs (post_id, created_at, id) where status = 'queued';

create function public.has_queued_attachments(p_post_id uuid) returns boolean
language sql stable security definer set search_path=public,pg_temp as $$
  select exists(select 1 from public.jobs where post_id=p_post_id and status='queued'
    and kind in ('correct','remainder') and payload ? 'attachment_photo_id')
$$;

create function public.preserve_attachment_queue_status() returns trigger
language plpgsql security definer set search_path=public,pg_temp as $$
begin
  if new.status in ('ready','queued','failed') and public.has_queued_attachments(new.id) then
    new.status:='processing';
    new.fail_reason:=null;
  elsif new.status='failed' and new.analysis_initialized_at is not null and exists (
    select 1 from public.jobs where id=new.active_job_id and post_id=new.id
      and status='error' and payload ? 'attachment_photo_id'
  ) then
    new.status:=case when new.needs_input is null then 'ready' else 'needs_input' end;
    new.fail_reason:=null;
  end if;
  return new;
end $$;
create trigger preserve_attachment_queue_status before update of status on public.posts
for each row execute function public.preserve_attachment_queue_status();

-- Retriable is decided in one place: the worker's isRetriable() (timeouts,
-- transport errors, provider 429/5xx, deadlocks), passed here as p_retriable,
-- plus an attachment's expired quota window (claim_post_job and
-- requeue_rate_limited_job). A terminal job records that flag, so an
-- attachment photo is flagged failed only for a non-retriable failure; a
-- retriable one leaves the photo pending and enqueues a screen (below).
create or replace function public.fail_job(p_job_id uuid,p_message text,p_retriable boolean) returns void
language plpgsql security definer set search_path=public,pg_temp as $$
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
  update public.jobs set status='error',finished_at=clock_timestamp(),error=p_message,
   payload=payload||jsonb_build_object('failure_retriable',p_retriable) where id=p_job_id;
  -- A retriable attachment failure leaves its photo pending. A screen-only
  -- recompute picks it up after 5 minutes without the owner doing anything:
  -- runJob screens every pending photo of the meal. One per meal; it never
  -- enqueues another, so a failing screen ends at the stall check, not a loop.
  if p_retriable and v_job.payload ? 'attachment_photo_id' then
   insert into public.jobs(post_id,kind,priority,status,payload,run_after)
   select v_job.post_id,'recompute',100,'queued',jsonb_build_object('reason','photo_screen'),clock_timestamp()+interval '5 minutes'
   where not exists(select 1 from public.jobs where post_id=v_job.post_id and kind='recompute'
     and status in ('queued','running') and payload->>'reason'='photo_screen');
  end if;
  if owns and v_job.kind<>'card_backfill' and v_job.payload->>'reason' is distinct from 'photo_screen' then
   update public.posts set status='failed',fail_reason=split_part(p_message,E'\n',1) where id=v_job.post_id;
  end if;
 else
  update public.jobs set status='queued',finished_at=null,error=p_message,
   run_after=clock_timestamp()+interval '30 seconds'*power(2,v_job.attempts-1) where id=p_job_id;
 end if;
end $$;
revoke all on function public.fail_job(uuid,text,boolean) from public,anon,authenticated;
grant execute on function public.fail_job(uuid,text,boolean) to service_role;

create function public.flag_failed_attachment() returns trigger
language plpgsql security definer set search_path=public,pg_temp as $$
begin
  update public.post_media set attachment_analysis_failed=true
  where id=(new.payload->>'attachment_photo_id')::uuid and post_id=new.post_id;
  return new;
end $$;
create trigger flag_failed_attachment after update of status on public.jobs
for each row when (old.status is distinct from new.status and new.status='error' and new.payload ? 'attachment_photo_id'
  and new.payload->>'failure_retriable' is distinct from 'true'
  and new.payload->>'correction_applied' is distinct from 'true'
  and new.payload->>'remainder_applied' is distinct from 'true')
execute function public.flag_failed_attachment();

revoke all on function public.has_queued_attachments(uuid),public.preserve_attachment_queue_status(),
  public.flag_failed_attachment() from public,anon,authenticated;

-- Checkpoints are job-private working data. Publish through the final revision
-- writer only after every batch completes and the meal snapshot matches.
create function public.save_food_photo_checkpoint(p_job_id uuid,p_started_at timestamptz,p_checkpoint jsonb) returns boolean
language plpgsql security definer set search_path=public,pg_temp as $$
declare target_post uuid; job public.jobs; prior jsonb; next_offset integer;
begin
 if jsonb_typeof(p_checkpoint) is distinct from 'object'
    or coalesce(p_checkpoint->>'scope','') !~ '^[a-f0-9]{64}$'
    or coalesce(p_checkpoint->>'next','') !~ '^[0-9]{1,3}$'
    or jsonb_typeof(p_checkpoint->'base') is distinct from 'object' then
  raise exception 'Invalid photo batch checkpoint' using errcode='22023';
 end if;
 next_offset:=(p_checkpoint->>'next')::integer;
 if next_offset>public.meal_attachment_photo_limit() then
  raise exception 'Photo batch checkpoint exceeds photo limit' using errcode='22023';
 end if;
 select post_id into target_post from public.jobs where id=p_job_id;
 perform 1 from public.posts where id=target_post and deleted_at is null for update;
 if not found then return false;end if;
 select * into job from public.jobs where id=p_job_id and post_id=target_post and status='running'
   and kind in ('correct','recompute') and started_at=p_started_at for update;
 if not found or not public.post_work_matches(target_post,p_job_id) then return false;end if;
 prior:=job.payload->'food_photo_checkpoint';
 if prior->>'scope'=p_checkpoint->>'scope' and next_offset<=(prior->>'next')::integer then
  return prior=p_checkpoint;
 end if;
 -- A newly committed batch gives the next batch normal retry capacity. A
 -- repeated acknowledgement or a failed batch earns no fresh attempts.
 update public.jobs set attempts=least(attempts,1),
   payload=payload||jsonb_build_object('food_photo_checkpoint',p_checkpoint) where id=p_job_id;
 return true;
end $$;
revoke all on function public.save_food_photo_checkpoint(uuid,timestamptz,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.save_food_photo_checkpoint(uuid,timestamptz,jsonb) to service_role;

create function public.clear_terminal_food_photo_checkpoint() returns trigger
language plpgsql set search_path=public,pg_temp as $$
begin
 new.payload:=new.payload-'food_photo_checkpoint';
 return new;
end $$;
create trigger clear_terminal_food_photo_checkpoint before update of status on public.jobs
for each row when (new.status in ('finished','error') and new.payload ? 'food_photo_checkpoint')
execute function public.clear_terminal_food_photo_checkpoint();
revoke all on function public.clear_terminal_food_photo_checkpoint() from public,anon,authenticated;

create or replace function public.complete_empty_correction(p_post_id uuid,p_job_id uuid) returns boolean
language plpgsql security definer set search_path=public,pg_temp as $$
declare applied uuid[]; sequence bigint; recovered_photo boolean;
begin
 perform 1 from public.posts where id=p_post_id for update;
 if not found then raise exception 'Post missing' using errcode='42501';end if;
 if not public.post_work_matches(p_post_id,p_job_id) then raise exception 'Correction job no longer owns this meal' using errcode='PT409';end if;
 select payload->>'photo_in_initial_recovery'='true' into recovered_photo
 from public.jobs where id=p_job_id and post_id=p_post_id and kind='correct' and status='running';
 if not found then raise exception 'Correction job missing' using errcode='22023';end if;
 select coalesce(array_agg(distinct value::uuid),array[]::uuid[]) into applied
 from public.jobs j cross join lateral jsonb_array_elements_text(coalesce(j.payload->'correction_pending_ids','[]'::jsonb))
 where j.post_id=p_post_id and j.kind='correct' and j.payload->>'correction_applied'='true';
 if exists(select 1 from public.post_comments where post_id=p_post_id and author='user' and not(id=any(applied))) then return false;end if;
 select coalesce(max((payload->>'correction_sequence')::bigint),0) into sequence from public.jobs
 where post_id=p_post_id and kind='correct' and payload->>'correction_applied'='true';
 update public.jobs set payload=payload||jsonb_build_object('correction_applied',true,'correction_sequence',sequence,'correction_pending_ids','[]'::jsonb)
 where id=p_job_id;
 -- Initial publication queues the question while this recovery correction is
 -- running. When the photo was already analyzed and no work remains, expose it.
 if recovered_photo and not public.has_queued_attachments(p_post_id) then
  update public.posts set status='needs_input' where id=p_post_id and needs_input is not null;
 end if;
 return true;
end $$;

-- Writers must validate exactly the same photo snapshot as the worker.
-- Fails closed like the worker: a missing job, or an attachment job claimed
-- without its cutoff, sees no later photo. A job claimed before this
-- migration has no cutoff and keeps every photo, as before.
create function public.photo_in_attachment_job(p_job_id uuid,p_added_at timestamptz) returns boolean
language sql stable security definer set search_path=public,pg_temp as $$
  select p_added_at is null or coalesce((
    select case
      when job.payload ? 'photo_cutoff_at' then p_added_at <= (job.payload->>'photo_cutoff_at')::timestamptz
      when job.payload ? 'attachment_position' then false
      else true
    end from public.jobs job where job.id=p_job_id),false)
$$;
revoke all on function public.photo_in_attachment_job(uuid,timestamptz) from public,anon,authenticated;

-- A photo-specific question leaves the existing food base and item revision
-- available for the next attachment or the owner's reply.
create function public.persist_food_photo_question(p_post_id uuid,p_job_id uuid,p_expected uuid[],p_question jsonb,
 p_question_photo_ids uuid[],p_progress jsonb default null) returns boolean
language plpgsql security definer set search_path=public,pg_temp as $$
declare job public.jobs; parent public.jobs; sequence bigint; actual uuid[]; applied uuid[]; reply_pending boolean;
 consumed uuid[]:='{}'; progress_ids uuid[]; through uuid; prior_answers jsonb:='[]'; question_comment uuid;
begin
 perform 1 from public.posts where id=p_post_id for update;
 if not found or not public.post_work_matches(p_post_id,p_job_id) then raise exception 'Photo question no longer owns meal' using errcode='PT409';end if;
 select * into job from public.jobs where id=p_job_id and post_id=p_post_id and status='running' and kind='correct' for update;
 if not found then raise exception 'Photo question requires a claimed correction' using errcode='PT409';end if;
 through:=(job.payload->>'photo_question_through')::uuid;
 if through is not null then
  select * into parent from public.jobs where id=(job.payload->>'photo_question_job_id')::uuid and post_id=p_post_id
    and payload->>'correction_sequence'=job.payload->>'correction_from_sequence'
    and payload->>'correction_applied'='true' and payload->>'needs_input_question'='true'
    and jsonb_typeof(payload->'question_food_base')='object';
  if not found then raise exception 'Photo question history changed' using errcode='PT409';end if;
  prior_answers:=coalesce(parent.payload->'photo_question_answer_ids','[]'::jsonb);
  select coalesce(array_agg(value::uuid),'{}') into consumed from jsonb_array_elements_text(job.payload->'correction_pending_ids');
  if not(through=any(consumed)) or exists(select 1 from unnest(consumed) pending(id) where not exists(
    select 1 from public.post_comments c where c.id=pending.id and c.post_id=p_post_id and c.author='user' and c.reverted_at is null
  )) then raise exception 'Photo answer messages changed' using errcode='PT409';end if;
 elsif job.payload->>'photo_added' is distinct from 'true'
  or not exists(select 1 from public.post_media where post_id=p_post_id and kind='photo' and not not_eaten
    and not attachment_analysis_failed and id=(job.payload->>'added_media_id')::uuid
    and public.photo_in_attachment_job(p_job_id,attachment_added_at)) then
  raise exception 'Photo question requires an active food attachment' using errcode='PT409';
 end if;
 if job.payload->>'correction_applied'='true' then return false;end if;
 if jsonb_typeof(p_question) is distinct from 'object' or coalesce(length(btrim(p_question->>'question')),0) not between 1 and 1000 then
  raise exception 'Invalid photo question' using errcode='22023';
 end if;
 if coalesce(cardinality(p_question_photo_ids),0) not between 1 and 8 or cardinality(p_question_photo_ids) is distinct from (
  select count(*)::integer from public.post_media where post_id=p_post_id and id=any(p_question_photo_ids)
    and kind='photo' and not not_eaten and not attachment_analysis_failed
    and public.photo_in_attachment_job(p_job_id,attachment_added_at)
 ) then raise exception 'Photo question inputs changed' using errcode='PT409';end if;
 if p_progress is not null then
  if jsonb_typeof(p_progress->'food_photo_ids') is distinct from 'array' or jsonb_typeof(p_progress->'rows') is distinct from 'array' then
   raise exception 'Invalid provisional food analysis' using errcode='22023';end if;
  select coalesce(array_agg(value::uuid),'{}') into progress_ids from jsonb_array_elements_text(p_progress->'food_photo_ids');
  if progress_ids && p_question_photo_ids or cardinality(progress_ids) is distinct from (
   select count(*)::integer from public.post_media where post_id=p_post_id and id=any(progress_ids)
    and kind='photo' and not not_eaten and not attachment_analysis_failed and public.photo_in_attachment_job(p_job_id,attachment_added_at)
  ) then raise exception 'Provisional photo inputs changed' using errcode='PT409';end if;
 end if;
 select coalesce(max((payload->>'correction_sequence')::bigint),0) into sequence from public.jobs
 where post_id=p_post_id and kind='correct' and payload->>'correction_applied'='true';
 if (job.payload->>'correction_from_sequence')::bigint is distinct from sequence then raise exception 'Correction progress changed' using errcode='PT409';end if;
 select array_agg(id order by id) into actual from public.current_post_items where post_id=p_post_id;
 if actual is distinct from (select array_agg(id order by id) from unnest(p_expected) id) then
  raise exception 'Items changed during photo question' using errcode='PT409';
 end if;
 select coalesce(array_agg(distinct value::uuid),array[]::uuid[]) into applied
 from public.jobs j cross join lateral jsonb_array_elements_text(coalesce(j.payload->'correction_pending_ids','[]'))
 where j.post_id=p_post_id and j.kind='correct' and j.payload->>'correction_applied'='true';
 if consumed&&applied then raise exception 'Photo answer was already applied' using errcode='PT409';end if;
 select exists(select 1 from public.post_comments where post_id=p_post_id and author='user'
  and reverted_at is null and not(id=any(applied||consumed))) into reply_pending;
 insert into public.post_comments(post_id,author,body) values(p_post_id,'model',p_question->>'question') returning id into question_comment;
 update public.jobs set payload=payload||jsonb_build_object('correction_applied',true,
  'needs_input_question',true,'question_comment_id',question_comment,'correction_sequence',sequence+1,'correction_pending_ids',to_jsonb(consumed),
  'question_photo_ids',to_jsonb(p_question_photo_ids),'question_food_base',p_progress,
  'photo_question_answer_ids',prior_answers||to_jsonb(consumed)) where id=p_job_id;
 if reply_pending then
  -- A queued attachment never carries a reply to this question; the reply job claims ahead of it.
  insert into public.jobs(post_id,kind,priority,status,created_at)
  select p_post_id,'correct',100,'queued',clock_timestamp() where not exists(select 1 from public.jobs where post_id=p_post_id and kind='correct'
    and status='queued' and not(payload ? 'attachment_position'));
 end if;
 update public.posts set status=case when reply_pending or public.has_queued_attachments(p_post_id) then 'processing' else 'needs_input' end,
  needs_input=p_question,fail_reason=null where id=p_post_id;
 return not reply_pending;
end $$;
revoke all on function public.persist_food_photo_question(uuid,uuid,uuid[],jsonb,uuid[],jsonb) from public,anon,authenticated,service_role;
grant execute on function public.persist_food_photo_question(uuid,uuid,uuid[],jsonb,uuid[],jsonb) to service_role;

create or replace function public.persist_food_photo_correction(p_post_id uuid,p_job_id uuid,p_expected uuid[],p_items jsonb,p_message jsonb,p_base jsonb,p_comments uuid[],p_photos uuid[]) returns boolean
language plpgsql security definer set search_path=public,pg_temp as $$
declare stored jsonb; job public.jobs; actual uuid[]; proposed uuid[]; changed boolean; row jsonb; fresh uuid; assigned uuid[]:='{}'; through uuid;
begin
 select removal_analysis_base into stored from public.posts where id=p_post_id for update;
 if not found or stored is null or not public.post_work_matches(p_post_id,p_job_id) then raise exception 'Food addition no longer owns meal or base' using errcode='PT409';end if;
 select * into job from public.jobs where id=p_job_id and post_id=p_post_id and status='running' and kind='correct' for update;
 if not found then raise exception 'Food correction job missing' using errcode='PT409';end if;
 through:=(job.payload->>'photo_question_through')::uuid;
 if through is not null then
  if not exists(select 1 from public.jobs parent where parent.id=(job.payload->>'photo_question_job_id')::uuid
    and parent.post_id=p_post_id and parent.payload->>'correction_applied'='true' and parent.payload->>'needs_input_question'='true'
    and parent.payload->>'correction_sequence'=job.payload->>'correction_from_sequence'
    and jsonb_typeof(parent.payload->'question_food_base')='object') then
   raise exception 'Photo question history changed' using errcode='PT409';end if;
 elsif job.payload->>'photo_added' is distinct from 'true' or not exists(
  select 1 from public.post_media where id=(job.payload->>'added_media_id')::uuid and post_id=p_post_id
    and kind='photo' and not not_eaten and not attachment_analysis_failed
    and public.photo_in_attachment_job(p_job_id,attachment_added_at)
 ) then raise exception 'Known food addition required' using errcode='42501';end if;
 if jsonb_typeof(p_base->'rows') is distinct from 'array' or jsonb_typeof(p_base->'food_photo_ids') is distinct from 'array' then raise exception 'Invalid added food analysis base' using errcode='22023';end if;
 select coalesce(array_agg(id order by id),'{}') into actual from public.post_media where post_id=p_post_id and kind='photo' and not not_eaten
  and not attachment_analysis_failed and public.photo_in_attachment_job(p_job_id,attachment_added_at);
 select coalesce(array_agg(value::uuid order by value::uuid),'{}') into proposed from jsonb_array_elements_text(p_base->'food_photo_ids');
 if actual is distinct from proposed then raise exception 'Food photos changed during addition' using errcode='PT409';end if;
 select coalesce(array_agg(id order by created_at,id),'{}') into actual from public.post_comments where post_id=p_post_id and author='user' and reverted_at is null;
 if actual is distinct from p_comments then raise exception 'Corrections changed during addition' using errcode='PT409';end if;
 select coalesce(array_agg(id order by position,id),'{}') into actual from public.post_media where post_id=p_post_id and kind='photo' and not_eaten
  and not attachment_analysis_failed and public.photo_in_attachment_job(p_job_id,attachment_added_at);
 if actual is distinct from p_photos then raise exception 'Leftovers changed during addition' using errcode='PT409';end if;
 -- Its correction sequence and pending-id checks remain the existing writer's.
 if through is null then
  changed:=public.persist_photo_correction(p_post_id,p_job_id,p_expected,p_items,p_message,null::jsonb);
 else
  changed:=public.persist_correction(p_post_id,p_job_id,p_expected,through,p_items,p_message);
 end if;
 if changed then
  -- The unchanged photo writer carries prior leftovers through supersedes, but
  -- a fresh replay can also assign leftovers to a newly named food. Match each
  -- newly inserted row once, then install its complete replay metadata here.
  perform set_config('mfa.reset_leftovers','on',true);
  for row in select value from jsonb_array_elements(p_items) loop
   select i.id into fresh from public.current_post_items i join public.item_nutrition n on n.post_item_id=i.id
   where i.post_id=p_post_id and not(i.id=any(assigned)) and i.name=row->>'name'
    and i.portion_grams is not distinct from (row->>'portion_grams')::numeric
    and i.portion_text is not distinct from row->>'portion_text'
    and i.supersedes is not distinct from nullif(row->>'supersedes','')::uuid
    and i.box is not distinct from nullif(row->'box','null'::jsonb)
    and i.mask_path is not distinct from row->>'mask_path'
    and n.source_ref is not distinct from row#>>'{nutrition,source_ref}'
    and n.calories is not distinct from (row#>>'{nutrition,calories}')::numeric
    and n.protein_g is not distinct from (row#>>'{nutrition,protein_g}')::numeric
    and n.carbs_g is not distinct from (row#>>'{nutrition,carbs_g}')::numeric
    and n.fat_g is not distinct from (row#>>'{nutrition,fat_g}')::numeric
    and n.fibre_g is not distinct from (row#>>'{nutrition,fibre_g}')::numeric
    and n.sugar_g is not distinct from (row#>>'{nutrition,sugar_g}')::numeric
    and n.sodium_mg is not distinct from (row#>>'{nutrition,sodium_mg}')::numeric
    and n.micronutrients is not distinct from coalesce(row#>'{nutrition,micronutrients}','[]'::jsonb)
   order by i.id limit 1;
   if not found then raise exception 'Replayed photo metadata has no matching new item' using errcode='PT409';end if;
   update public.post_items set not_eaten_grams=(row->>'not_eaten_grams')::integer,not_eaten_calories=(row->>'not_eaten_calories')::numeric,not_eaten_count_text=row->>'not_eaten_count_text',count_text=row->>'count_text',gtin=row->>'gtin' where id=fresh;
   assigned:=array_append(assigned,fresh);
  end loop;
  perform set_config('mfa.reset_leftovers','off',true);
  update public.posts set removal_analysis_base=p_base,
    needs_input=case when through is null then needs_input else null end where id=p_post_id;
 end if;
 return changed;
end $$;

create or replace function public.persist_food_removal_rebuild(p_post_id uuid,p_job_id uuid,p_expected uuid[],p_comments uuid[],p_photos uuid[],p_items jsonb,p_message jsonb,p_base jsonb default null) returns boolean
language plpgsql security definer set search_path=public,pg_temp as $$
declare actual uuid[]; proposed uuid[]; stored jsonb; changed boolean; identification jsonb;
begin
 -- Match fail_job, discard and correction: acquire the post before the job.
 select removal_analysis_base into stored from public.posts where id=p_post_id for update;
 if not found then raise exception 'Rebuild no longer owns meal' using errcode='PT409';end if;
 perform 1 from public.jobs where id=p_job_id and post_id=p_post_id and status='running' for update;
 if not found or not public.post_work_matches(p_post_id,p_job_id) then raise exception 'Rebuild no longer owns meal' using errcode='PT409';end if;
 select coalesce(array_agg(id order by id),'{}') into actual from public.post_media where post_id=p_post_id and kind='photo' and not not_eaten
  and not attachment_analysis_failed and public.photo_in_attachment_job(p_job_id,attachment_added_at);
 if p_base is not null then
  if not exists(select 1 from public.jobs where id=p_job_id and post_id=p_post_id and status='running' and kind='recompute'
    and (payload->>'food_photo_removed'='true' or (payload->>'media_unmarked'='true' and stored is not null)
      or (payload->>'reason'='correction_reverted' and (stored->'photo_answer_ids') ? (payload->>'comment_id')))
  ) then raise exception 'New food analysis requires photo removal or a reverted photo answer' using errcode='42501';end if;
  if jsonb_typeof(p_base->'rows') is distinct from 'array' or jsonb_typeof(p_base->'food_photo_ids') is distinct from 'array' then raise exception 'Invalid food analysis base' using errcode='22023';end if;
  identification:=p_base->'identification';
  if jsonb_typeof(identification) is distinct from 'object'
  or not(identification ?& array['model','host','isLabel','openFailed'])
  or jsonb_typeof(identification->'isLabel') is distinct from 'boolean'
  or jsonb_typeof(identification->'openFailed') is distinct from 'boolean'
  or jsonb_typeof(identification->'model') not in ('string','null')
  or jsonb_typeof(identification->'host') not in ('string','null') then
   raise exception 'Fresh food analysis requires identification facts' using errcode='22023';
  end if;
  stored:=p_base;
 end if;
 if stored is not null then
  select coalesce(array_agg(value::uuid order by value::uuid),'{}') into proposed from jsonb_array_elements_text(stored->'food_photo_ids');
  if actual is distinct from proposed then raise exception 'Food analysis base photos changed' using errcode='PT409';end if;
 end if;
 -- Delegate to the structured writer with the same fences.
 changed:=public.persist_removed_rebuild(p_post_id,p_job_id,p_expected,p_comments,p_photos,p_items,p_message);
 if changed and p_base is not null then
  perform public.write_identification_facts(p_post_id,p_job_id,identification->>'model',identification->>'host',(identification->>'isLabel')::boolean,(identification->>'openFailed')::boolean);
  update public.posts set removal_analysis_base=p_base where id=p_post_id;
 end if;
 return changed;
end $$;

-- Preserve the name and nutrition lineage from 0125. Scope the leftovers
-- comparison to the photos this job owns.
create or replace function public.persist_removed_rebuild(
  p_post_id uuid, p_job_id uuid, p_expected uuid[], p_comments uuid[],
  p_photos uuid[], p_items jsonb, p_message jsonb
) returns boolean
language plpgsql security definer set search_path=public,pg_temp as $$
declare actual uuid[]; row jsonb; n jsonb; new_id uuid; prior uuid;
begin
 perform 1 from public.posts where id=p_post_id for update;
 if not found or not public.post_work_matches(p_post_id,p_job_id) then raise exception 'Rebuild no longer owns meal' using errcode='PT409';end if;
 if exists(select 1 from public.jobs where id=p_job_id and post_id=p_post_id and payload->>'removal_rebuilt'='true') then return false;end if;
 if not exists(select 1 from public.jobs where id=p_job_id and post_id=p_post_id and kind='recompute' and status='running' and payload->>'reason' in ('media_removed','correction_reverted')) then raise exception 'Rebuild job missing' using errcode='42501';end if;
 select array_agg(id order by id) into actual from public.current_post_items where post_id=p_post_id;
 if actual is distinct from (select array_agg(id order by id) from unnest(p_expected) id) then raise exception 'Meal changed during rebuild' using errcode='PT409';end if;
 select coalesce(array_agg(id order by created_at,id),'{}') into actual from public.post_comments where post_id=p_post_id and author='user' and reverted_at is null;
 if actual is distinct from p_comments then raise exception 'Corrections changed during rebuild' using errcode='PT409';end if;
 select coalesce(array_agg(id order by position,id),'{}') into actual from public.post_media where post_id=p_post_id and kind='photo' and not_eaten and not attachment_analysis_failed and public.photo_in_attachment_job(p_job_id,attachment_added_at);
 if actual is distinct from p_photos then raise exception 'Photos changed during rebuild' using errcode='PT409';end if;
 if jsonb_typeof(p_items) is distinct from 'array' or octet_length(p_message::text)>100000 or p_message is null then raise exception 'Invalid rebuilt revision' using errcode='22023';end if;
 perform set_config('mfa.reset_leftovers','on',true);
 update public.post_items set superseded_at=clock_timestamp() where post_id=p_post_id and superseded_at is null;
 for row in select value from jsonb_array_elements(p_items) loop
  prior:=nullif(row->>'supersedes','')::uuid;
  if prior is not null and not(prior=any(p_expected)) then raise exception 'Invalid rebuild ancestor' using errcode='22023';end if;
  insert into public.post_items(post_id,name,portion_text,portion_grams,box,mask_path,source,gtin,not_eaten_grams,not_eaten_calories,count_text,not_eaten_count_text,supersedes)
   values(p_post_id,row->>'name',row->>'portion_text',(row->>'portion_grams')::numeric,row->'box',row->>'mask_path','model',row->>'gtin',(row->>'not_eaten_grams')::integer,(row->>'not_eaten_calories')::numeric,row->>'count_text',row->>'not_eaten_count_text',prior) returning id into new_id;
  n:=row->'nutrition';
  -- Copy additive nutrition fields (including the independent drink category)
  -- without depending on another Run 6 migration having been applied first.
  insert into public.item_nutrition(post_item_id,calories,protein_g,carbs_g,fat_g,fibre_g,sugar_g,sodium_mg,micronutrients,source_ref,food_category,record_description,record_data_type,resolution,name_ja)
  select new_id,(n->>'calories')::numeric,(n->>'protein_g')::numeric,(n->>'carbs_g')::numeric,(n->>'fat_g')::numeric,(n->>'fibre_g')::numeric,(n->>'sugar_g')::numeric,(n->>'sodium_mg')::numeric,coalesce(n->'micronutrients','[]'::jsonb),n->>'source_ref',n->>'food_category',
   case when record_source.post_item_id is not null then record_source.record_description else n->>'record_description' end,
   case when record_source.post_item_id is not null then record_source.record_data_type else n->>'record_data_type' end,
   coalesce(nullif(n->'resolution','null'::jsonb),record_source.resolution), case when (n)?'name_ja' then public.read_item_name_ja((n)->'name_ja') when record_source.post_item_id is not null and exists(select 1 from public.post_items lineage where lineage.id=record_source.post_item_id and lineage.name=row->>'name') then record_source.name_ja else null end
  from (select 1) as one_row left join public.item_nutrition record_source
    on record_source.post_item_id=prior and record_source.source_ref=n->>'source_ref';
 end loop;
 perform public.append_meal_summary(p_post_id,p_message);
 update public.jobs set payload=payload||jsonb_build_object('removal_rebuilt',true) where id=p_job_id;
 -- Include these messages in future correction windows without re-applying them.
 insert into public.jobs(post_id,kind,status,priority,payload,finished_at)
 values(p_post_id,'correct','finished',100,jsonb_build_object('correction_applied',true,'correction_pending_ids',to_jsonb(p_comments),'correction_sequence',coalesce((select max((payload->>'correction_sequence')::bigint) from public.jobs where post_id=p_post_id and kind='correct' and payload->>'correction_applied'='true'),0)+1),now());
 perform set_config('mfa.reset_leftovers','off',true);
 return true;
end $$;

-- An initial analysis may leave the meal processing because attachments
-- already exist. Original leftovers still precede those newly queued photos.
create or replace function public.queue_post_remainder(p_post_id uuid,p_job_id uuid) returns boolean
language plpgsql security definer set search_path=public,pg_temp as $$
declare inserted integer; started timestamptz;
begin
  perform 1 from public.posts where id=p_post_id and analysis_initialized_at is not null
    and status in ('ready','processing') and needs_input is null for update;
  if not found or not public.post_work_matches(p_post_id,p_job_id) then return false; end if;
  select created_at into started from public.jobs where id=p_job_id;
  insert into public.jobs(post_id,kind,priority,status,payload,created_at)
  select p_post_id,'remainder',100,'queued',jsonb_build_object('remainder_photo_id',id),
    coalesce(started,clock_timestamp()) + (row_number() over(order by position,id))*interval '1 microsecond'
  from public.post_media where post_id=p_post_id and kind='photo' and not_eaten
    and not attachment_analysis_failed and public.photo_in_attachment_job(p_job_id,attachment_added_at)
  on conflict do nothing;
  get diagnostics inserted=row_count;
  if inserted=0 then return false; end if;
  update public.posts set status='processing' where id=p_post_id;
  return true;
end $$;

notify pgrst,'reload schema';
commit;
