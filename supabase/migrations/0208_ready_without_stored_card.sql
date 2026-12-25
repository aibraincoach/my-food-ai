-- #1434: a meal becomes ready on its numbers alone. Apply before the app that stops storing the results picture;
-- the app before it keeps working. Pictures and rows already stored are left as they are.
begin;
set local lock_timeout='1s';
set local statement_timeout='10s';
CREATE OR REPLACE FUNCTION public.mark_post_ready(p_post_id uuid, p_job_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare current_status text; asked jsonb; asked_after bigint;
begin
 select status,needs_input into current_status,asked from public.posts where id=p_post_id for update;
 if not found or current_status in ('failed','needs_input') or not public.post_work_matches(p_post_id,p_job_id) then return false;end if;
 if exists(select 1 from public.jobs where post_id=p_post_id and kind='correct' and status in ('queued','running')
   and not coalesce((payload->>'correction_applied')::boolean,false)) then
  update public.posts set status=case when status in ('processing','needs_input') then status else 'queued' end where id=p_post_id;
  return false;end if;
 -- An unanswered question keeps the meal waiting. Only a correction applied after the question answers it.
 if asked is not null then
  select coalesce(max((payload->>'correction_sequence')::bigint),0) into asked_after
   from public.jobs where post_id=p_post_id and kind='correct' and payload->>'needs_input_question'='true';
  if not exists(select 1 from public.jobs where post_id=p_post_id and kind='correct'
    and payload->>'correction_applied'='true' and not coalesce((payload->>'needs_input_question')::boolean,false)
    and (payload->>'correction_sequence')::bigint>asked_after) then
   update public.posts set status='needs_input' where id=p_post_id;
   return false;end if;
 end if;
 if exists(select 1 from public.current_post_items i left join public.item_nutrition n on n.post_item_id=i.id
   where i.post_id=p_post_id and n.post_item_id is null) then return false;end if;
 update public.posts set status='ready',fail_reason=null,needs_input=null where id=p_post_id;
 return true;
end $function$
;

CREATE OR REPLACE FUNCTION public.remove_leftovers_snapshot(p_post_id uuid, p_user_id uuid, p_photo_id uuid, p_version text, p_target_job_id uuid, p_items jsonb, p_message jsonb)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
 SET lock_timeout TO '1s'
 SET statement_timeout TO '5s'
AS $function$
declare meal public.posts; photo public.post_media; state jsonb; before_job uuid; after_job uuid; active public.jobs; writer_id uuid; expected uuid[]; changed boolean; prefix text;
begin
 select * into meal from public.posts where id=p_post_id and user_id=p_user_id and deleted_at is null for update;
 if not found then return false;end if;
 if meal.status not in('ready','failed') then raise exception 'Meal work is still running' using errcode='PT409';end if;
 if exists(select 1 from public.jobs where post_id=meal.id and status in('queued','running') and kind in('analyze','correct','recompute','remainder')) then raise exception 'Meal work is still running' using errcode='PT409';end if;
 perform id from public.current_post_items where post_id=meal.id order by id for update;
 perform n.post_item_id from public.item_nutrition n join public.current_post_items i on i.id=n.post_item_id where i.post_id=meal.id order by n.post_item_id for update of n;
 state:=public.leftovers_removal_snapshot(meal.id,p_user_id);
 if state->>'version' is distinct from p_version then raise exception 'Meal changed during leftovers removal' using errcode='PT409';end if;
 if jsonb_array_length(state->'items')>512 or jsonb_array_length(state->'lineage')>512 then raise exception 'Leftovers history exceeds request bounds' using errcode='22023';end if;
 select * into photo from public.post_media where id=p_photo_id and post_id=meal.id and kind='photo' and not_eaten for update;
 if not found then return false;end if;
 select (r->>'id')::uuid into before_job from jsonb_array_elements(state->'photos') m join jsonb_array_elements(state->'receipts') r on r#>>'{payload,remainder_photo_id}'=m->>'id' where m->>'not_eaten'='true' order by (m->>'position')::integer desc,m->>'id' desc limit 1;
 select (r->>'id')::uuid into after_job from jsonb_array_elements(state->'photos') m join jsonb_array_elements(state->'receipts') r on r#>>'{payload,remainder_photo_id}'=m->>'id' where m->>'not_eaten'='true' and m->>'id'<>p_photo_id::text order by (m->>'position')::integer desc,m->>'id' desc limit 1;
 if after_job is distinct from p_target_job_id then raise exception 'Accepted leftovers changed' using errcode='PT409';end if;
 changed:=before_job is distinct from after_job;
 select * into active from public.jobs where id=meal.active_job_id and post_id=meal.id;
 if changed then
  if jsonb_typeof(p_items) is distinct from 'array' or octet_length(p_items::text)>1048576 then raise exception 'Invalid retained leftovers rows' using errcode='22023';end if;
  select array_agg(id order by id) into expected from public.current_post_items where post_id=meal.id;
  insert into public.jobs(post_id,kind,status,attempts,started_at,payload) values(meal.id,'recompute','running',1,clock_timestamp(),jsonb_build_object('post_ownership',true,'reason','leftovers_snapshot_removed','remainder_photo_id',photo.id,'leftovers_removal',true)) returning id into writer_id;
  update public.posts set status='processing',active_job_id=writer_id,fail_reason=null where id=meal.id;
  -- This synchronous maintenance job finishes inside this transaction. It is
  -- not a second analysis receipt for the removed photo: preserve the unique
  -- remainder-per-photo fence and the original accepted receipts unchanged.
  -- Reuse the shared snapshot writer and all its item-ID/stored-mass fences.
  perform public.apply_post_remainder(meal.id,writer_id,photo.id,expected,p_items,p_message);
  if not public.mark_post_ready(meal.id,writer_id) then raise exception 'Retained leftovers could not publish' using errcode='PT409';end if;
  update public.jobs set status='finished',finished_at=clock_timestamp() where id=writer_id;
  if meal.status='failed' and not coalesce(active.kind='remainder' and active.status='error' and active.payload->>'remainder_photo_id'=photo.id::text,false) then
   -- Removing another accepted photo does not dismiss an unrelated failure.
   update public.posts set status='failed',fail_reason=meal.fail_reason,active_job_id=meal.active_job_id where id=meal.id;
  end if;
 else
  -- A never-applied bad photo has no nutritional effect. Preserve every item
  -- and nutrition byte; clear its failure only when it owns that failure.
  if meal.status='failed' and active.kind='remainder' and active.status='error' and active.payload->>'remainder_photo_id'=photo.id::text then
   update public.posts set status='ready',fail_reason=null where id=meal.id;
  end if;
 end if;
 prefix:=p_user_id::text||'/'||meal.id::text||'/';
 if left(photo.storage_path,length(prefix))<>prefix or '..'=any(string_to_array(photo.storage_path,'/')) then raise exception 'Invalid cleanup path' using errcode='22023';end if;
 insert into public.jobs(post_id,kind,priority,status,payload) values(null,'media_cleanup',200,'queued',jsonb_build_object('owner_id',p_user_id,'deleted_post_id',meal.id,'paths',jsonb_build_array(photo.storage_path,regexp_replace(photo.storage_path,'[.]jpg$','.feed.jpg')),'exact',true,'removed_media_id',photo.id));
 delete from public.post_media where id=photo.id;
 return true;
end $function$
;

-- Only a run by hand called this. Waiting picture jobs have nothing left to do.
drop function public.enqueue_card_backfill();
update public.jobs set status='finished',finished_at=clock_timestamp(),error=null,
 payload=payload||jsonb_build_object('skipped_reason','the results picture is no longer stored') where kind='card_backfill' and status='queued';
notify pgrst,'reload schema';
commit;
