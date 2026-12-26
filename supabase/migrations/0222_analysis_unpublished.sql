-- #1903: a photo copy failed after the analysis finished. Keep the analysis, so the retry asks no model again,
-- and leave the meal unpublished: the retry publishes it once every copy is stored. A meal that waits for an answer
-- keeps waiting: claiming the retry sets it to 'processing', so the job remembers the question and restores it.
begin;
set local lock_timeout='1s';
set local statement_timeout='30s';
create function public.persist_analysis_unpublished(
 p_post_id uuid,p_job_id uuid,p_items jsonb,p_message jsonb,p_needs_input jsonb,
 p_identify_model text,p_identify_host text,p_is_label boolean,p_open_identify_failed boolean,p_question jsonb
) returns boolean language plpgsql security definer set search_path=public,pg_temp as $$
declare initialized timestamptz;
begin
 select analysis_initialized_at into initialized from public.posts where id=p_post_id for update;
 perform public.persist_analysis_with_facts(p_post_id,p_job_id,p_items,p_message,p_needs_input,
  p_identify_model,p_identify_host,p_is_label,p_open_identify_failed,p_question);
 -- Same transaction, so nobody sees the meal ready in between. A replay of a saved analysis changes nothing.
 if initialized is null then update public.posts set status='processing' where id=p_post_id and status='ready';end if;
 return false;
end $$;
revoke all on function public.persist_analysis_unpublished(uuid,uuid,jsonb,jsonb,jsonb,text,text,boolean,boolean,jsonb) from public,anon,authenticated;
grant execute on function public.persist_analysis_unpublished(uuid,uuid,jsonb,jsonb,jsonb,text,text,boolean,boolean,jsonb) to service_role;
-- True while the meal still waits for its answer. False once the answer has been worked in; the retry then publishes.
create function public.hold_meal_question(p_post_id uuid,p_job_id uuid) returns boolean
language plpgsql security definer set search_path=public,pg_temp as $$
declare waiting boolean;
begin
 select needs_input is not null into waiting from public.posts where id=p_post_id for update;
 if not found or not public.post_work_matches(p_post_id,p_job_id) then raise exception 'Meal work no longer matches' using errcode='PT409';end if;
 update public.jobs set payload=payload||'{"question_held":true}' where id=p_job_id;
 if not waiting then return false;end if;
 update public.posts set status=case when exists(select 1 from public.jobs where post_id=p_post_id and id<>p_job_id and kind='correct'
   and status in ('queued','running') and not coalesce((payload->>'correction_applied')::boolean,false)) then 'queued' else 'needs_input' end
  where id=p_post_id;
 return true;
end $$;
revoke all on function public.hold_meal_question(uuid,uuid) from public,anon,authenticated;
grant execute on function public.hold_meal_question(uuid,uuid) to service_role;
notify pgrst,'reload schema';
commit;
