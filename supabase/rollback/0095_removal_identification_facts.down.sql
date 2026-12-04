-- Restore the original removal entry point before rolling back 0090. Separate PM order required.
begin;
set local lock_timeout='1s';
set local statement_timeout='5s';
do $$ begin
 if (select md5(prosrc) from pg_proc where oid=to_regprocedure('public.persist_food_removal_rebuild(uuid,uuid,uuid[],uuid[],uuid[],jsonb,text,jsonb)')) is distinct from '45fff3ec23613099d959094b65d1e781' then raise exception '0095 rollback removal body changed' using errcode='22023';end if;
end $$;
create or replace function public.persist_food_removal_rebuild(p_post_id uuid,p_job_id uuid,p_expected uuid[],p_comments uuid[],p_photos uuid[],p_items jsonb,p_reply text,p_base jsonb default null) returns boolean
language plpgsql security definer set search_path=public,pg_temp as $$
declare actual uuid[]; proposed uuid[]; stored jsonb; changed boolean;
begin
 select removal_analysis_base into stored from public.posts where id=p_post_id for update;
 if not found or not public.post_work_matches(p_post_id,p_job_id) then raise exception 'Rebuild no longer owns meal' using errcode='PT409';end if;
 select coalesce(array_agg(id order by id),'{}') into actual from public.post_media where post_id=p_post_id and kind='photo' and not not_eaten;
 if p_base is not null then
  if not exists(select 1 from public.jobs where id=p_job_id and post_id=p_post_id and status='running' and kind='recompute' and (payload->>'food_photo_removed'='true' or (payload->>'media_unmarked'='true' and stored is not null))) then raise exception 'New food analysis requires food removal' using errcode='42501';end if;
  if jsonb_typeof(p_base->'rows') is distinct from 'array' or jsonb_typeof(p_base->'food_photo_ids') is distinct from 'array' then raise exception 'Invalid food analysis base' using errcode='22023';end if;
  stored:=p_base;
 end if;
 if stored is not null then
  select coalesce(array_agg(value::uuid order by value::uuid),'{}') into proposed from jsonb_array_elements_text(stored->'food_photo_ids');
  if actual is distinct from proposed then raise exception 'Food analysis base photos changed' using errcode='PT409';end if;
 end if;
 -- Bind today's text overload explicitly; never redefine a pinned nutrition writer.
 changed:=public.persist_removed_rebuild(p_post_id,p_job_id,p_expected,p_comments,p_photos,p_items,p_reply);
 if changed and p_base is not null then update public.posts set removal_analysis_base=p_base where id=p_post_id;end if;
 return changed;
end $$;
revoke all on function public.persist_food_removal_rebuild(uuid,uuid,uuid[],uuid[],uuid[],jsonb,text,jsonb) from public,anon,authenticated;
grant execute on function public.persist_food_removal_rebuild(uuid,uuid,uuid[],uuid[],uuid[],jsonb,text,jsonb) to service_role;

commit;
