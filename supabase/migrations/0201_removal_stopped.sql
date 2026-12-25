-- #1987: a rebuild that can't place a change made by hand keeps the meal, puts the correction back and says so.
begin;
set local lock_timeout='1s';
set local statement_timeout='10s';
alter table public.post_comments drop constraint post_comment_one_content;
alter table public.post_comments add constraint post_comment_one_content check (
 (body is not null and message is null) or
 coalesce((body is null and message is not null and author='model' and jsonb_typeof(message)='object'
  and message->>'code' in ('mealSummary','editRemoved','editAdded','editRenamed','editPortion','productCorrected','removalStopped')
  and jsonb_typeof(message->'values')='object'),false)
);

create function public.persist_removal_stopped(p_post_id uuid,p_job_id uuid,p_expected uuid[],p_message jsonb,p_base jsonb default null) returns boolean
language plpgsql security definer set search_path=public,pg_temp as $$
declare job public.jobs; actual uuid[]; photos uuid[]; proposed uuid[];
begin
 perform 1 from public.posts where id=p_post_id for update;
 if not found or not public.post_work_matches(p_post_id,p_job_id) then raise exception 'Rebuild no longer owns meal' using errcode='PT409';end if;
 select * into job from public.jobs where id=p_job_id and post_id=p_post_id and kind='recompute' and status='running'
  and payload->>'reason' in ('media_removed','correction_reverted') for update;
 if not found then raise exception 'Rebuild job missing' using errcode='42501';end if;
 if job.payload->>'removal_rebuilt'='true' then return false;end if;
 if p_message->>'code' is distinct from 'removalStopped' or coalesce(jsonb_typeof(p_message#>'{values,correction}'),'') not in ('string','null') then raise exception 'Invalid kept-meal note' using errcode='22023';end if;
 select coalesce(array_agg(id order by id),'{}') into actual from public.current_post_items where post_id=p_post_id;
 if actual is distinct from (select coalesce(array_agg(id order by id),'{}') from unnest(p_expected) id) then raise exception 'Meal changed during rebuild' using errcode='PT409';end if;
 if job.payload->>'reason'='correction_reverted' then
  update public.post_comments set reverted_at=null where id=(job.payload->>'comment_id')::uuid and post_id=p_post_id and author='user';
  if not found then raise exception 'Correction missing' using errcode='22023';end if;
 end if;
 if p_base is not null then
  if not coalesce(job.payload->>'food_photo_removed'='true' or job.payload->>'media_unmarked'='true',false) or jsonb_typeof(p_base->'rows') is distinct from 'array' or jsonb_typeof(p_base->'food_photo_ids') is distinct from 'array' then raise exception 'Invalid food analysis base' using errcode='22023';end if;
  select coalesce(array_agg(id order by id),'{}') into photos from public.post_media where post_id=p_post_id and kind='photo' and not not_eaten;
  select coalesce(array_agg(value::uuid order by value::uuid),'{}') into proposed from jsonb_array_elements_text(p_base->'food_photo_ids');
  if photos is distinct from proposed then raise exception 'Food analysis base photos changed' using errcode='PT409';end if;
  update public.posts set removal_analysis_base=p_base where id=p_post_id;
 end if;
 insert into public.post_comments(post_id,author,message) values(p_post_id,'model',p_message);
 -- The worker reads this as done, so a retry only marks the meal ready.
 update public.jobs set payload=payload||jsonb_build_object('removal_rebuilt',true,'removal_stopped',true) where id=p_job_id;
 return true;
end $$;
revoke all on function public.persist_removal_stopped(uuid,uuid,uuid[],jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.persist_removal_stopped(uuid,uuid,uuid[],jsonb,jsonb) to service_role;

-- #1987: an added photo that is read against the meal as it stands saves its fresh food reading in the same step
-- as the foods, so a correction that fails or asks to start again leaves neither behind.
create function public.persist_photo_correction_with_base(p_post_id uuid,p_job_id uuid,p_expected uuid[],p_items jsonb,p_message jsonb,p_question jsonb,p_base jsonb) returns boolean
language plpgsql security definer set search_path=public,pg_temp as $$
declare actual uuid[]; proposed uuid[]; changed boolean;
begin
 perform 1 from public.posts where id=p_post_id for update;
 if not found or not public.post_work_matches(p_post_id,p_job_id) then raise exception 'Food reading no longer owns meal' using errcode='PT409';end if;
 if jsonb_typeof(p_base->'rows') is distinct from 'array' or jsonb_typeof(p_base->'food_photo_ids') is distinct from 'array' then raise exception 'Invalid food analysis base' using errcode='22023';end if;
 select coalesce(array_agg(id order by id),'{}') into actual from public.post_media where post_id=p_post_id and kind='photo' and not not_eaten;
 select coalesce(array_agg(value::uuid order by value::uuid),'{}') into proposed from jsonb_array_elements_text(p_base->'food_photo_ids');
 if actual is distinct from proposed then raise exception 'Food analysis base photos changed' using errcode='PT409';end if;
 -- Job, corrections and foods are checked by the existing writer.
 changed:=public.persist_photo_correction(p_post_id,p_job_id,p_expected,p_items,p_message,p_question);
 if changed then update public.posts set removal_analysis_base=p_base where id=p_post_id;end if;
 return changed;
end $$;
revoke all on function public.persist_photo_correction_with_base(uuid,uuid,uuid[],jsonb,jsonb,jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.persist_photo_correction_with_base(uuid,uuid,uuid[],jsonb,jsonb,jsonb,jsonb) to service_role;
notify pgrst,'reload schema';
commit;
