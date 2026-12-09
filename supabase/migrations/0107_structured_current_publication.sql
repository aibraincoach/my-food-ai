-- #1219: additive overloads for publication entry points introduced after 0084.
-- Final migration number is assigned during serialized integration.
begin;
set local lock_timeout='1s';
set local statement_timeout='5s';
create function public.persist_analysis_with_facts(
 p_post_id uuid,p_job_id uuid,p_items jsonb,p_message jsonb,p_needs_input jsonb,
 p_identify_model text,p_identify_host text,p_is_label boolean,p_open_identify_failed boolean,p_question jsonb
) returns boolean language plpgsql security definer set search_path=public,pg_temp as $$
declare initialized timestamptz; published boolean:=true;
begin
 select analysis_initialized_at into initialized from public.posts where id=p_post_id for update;
 if not found then raise exception 'Post not found' using errcode='42501';end if;
 perform 1 from public.jobs where id=p_job_id and post_id=p_post_id and status='running' for update;
 if not found then raise exception 'Analysis job no longer owns meal' using errcode='PT409';end if;
 if p_question is not null then
  published:=public.persist_analysis_with_question(p_post_id,p_job_id,p_items,p_message,p_question,p_identify_model,p_identify_host,p_is_label);
 else
  perform public.persist_approximated_analysis(p_post_id,p_job_id,p_items,p_message,p_needs_input,p_identify_model,p_identify_host,p_is_label);
 end if;
 if initialized is null then perform public.write_identification_facts(p_post_id,p_job_id,p_identify_model,p_identify_host,p_is_label,p_open_identify_failed);end if;
 return published;
end $$;
revoke all on function public.persist_analysis_with_facts(uuid,uuid,jsonb,jsonb,jsonb,text,text,boolean,boolean,jsonb) from public,anon,authenticated;
grant execute on function public.persist_analysis_with_facts(uuid,uuid,jsonb,jsonb,jsonb,text,text,boolean,boolean,jsonb) to service_role;

create function public.persist_food_removal_rebuild(p_post_id uuid,p_job_id uuid,p_expected uuid[],p_comments uuid[],p_photos uuid[],p_items jsonb,p_message jsonb,p_base jsonb default null) returns boolean
language plpgsql security definer set search_path=public,pg_temp as $$
declare actual uuid[]; proposed uuid[]; stored jsonb; changed boolean; identification jsonb;
begin
 -- Match fail_job, discard and correction: acquire the post before the job.
 select removal_analysis_base into stored from public.posts where id=p_post_id for update;
 if not found then raise exception 'Rebuild no longer owns meal' using errcode='PT409';end if;
 perform 1 from public.jobs where id=p_job_id and post_id=p_post_id and status='running' for update;
 if not found or not public.post_work_matches(p_post_id,p_job_id) then raise exception 'Rebuild no longer owns meal' using errcode='PT409';end if;
 select coalesce(array_agg(id order by id),'{}') into actual from public.post_media where post_id=p_post_id and kind='photo' and not not_eaten;
 if p_base is not null then
  if not exists(select 1 from public.jobs where id=p_job_id and post_id=p_post_id and status='running' and kind='recompute' and (payload->>'food_photo_removed'='true' or (payload->>'media_unmarked'='true' and stored is not null))) then raise exception 'New food analysis requires food removal' using errcode='42501';end if;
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
revoke all on function public.persist_food_removal_rebuild(uuid,uuid,uuid[],uuid[],uuid[],jsonb,jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.persist_food_removal_rebuild(uuid,uuid,uuid[],uuid[],uuid[],jsonb,jsonb,jsonb) to service_role;

create function public.persist_food_photo_correction(p_post_id uuid,p_job_id uuid,p_expected uuid[],p_items jsonb,p_message jsonb,p_base jsonb,p_comments uuid[],p_photos uuid[]) returns boolean
language plpgsql security definer set search_path=public,pg_temp as $$
declare stored jsonb; job public.jobs; actual uuid[]; proposed uuid[]; changed boolean; row jsonb; fresh uuid; assigned uuid[]:='{}';
begin
 select removal_analysis_base into stored from public.posts where id=p_post_id for update;
 if not found or stored is null or not public.post_work_matches(p_post_id,p_job_id) then raise exception 'Food addition no longer owns meal or base' using errcode='PT409';end if;
 select * into job from public.jobs where id=p_job_id and post_id=p_post_id and status='running' and kind='correct' for update;
 if not found or job.payload->>'photo_added' is distinct from 'true' or not exists(select 1 from public.post_media where id=(job.payload->>'added_media_id')::uuid and post_id=p_post_id and kind='photo' and not not_eaten) then raise exception 'Known food addition required' using errcode='42501';end if;
 if jsonb_typeof(p_base->'rows') is distinct from 'array' or jsonb_typeof(p_base->'food_photo_ids') is distinct from 'array' then raise exception 'Invalid added food analysis base' using errcode='22023';end if;
 select coalesce(array_agg(id order by id),'{}') into actual from public.post_media where post_id=p_post_id and kind='photo' and not not_eaten;
 select coalesce(array_agg(value::uuid order by value::uuid),'{}') into proposed from jsonb_array_elements_text(p_base->'food_photo_ids');
 if actual is distinct from proposed then raise exception 'Food photos changed during addition' using errcode='PT409';end if;
 select coalesce(array_agg(id order by created_at,id),'{}') into actual from public.post_comments where post_id=p_post_id and author='user' and reverted_at is null;
 if actual is distinct from p_comments then raise exception 'Corrections changed during addition' using errcode='PT409';end if;
 select coalesce(array_agg(id order by position,id),'{}') into actual from public.post_media where post_id=p_post_id and kind='photo' and not_eaten;
 if actual is distinct from p_photos then raise exception 'Leftovers changed during addition' using errcode='PT409';end if;
 -- Its correction sequence and pending-id checks remain the existing writer's.
 changed:=public.persist_photo_correction(p_post_id,p_job_id,p_expected,p_items,p_message,null::jsonb);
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
  update public.posts set removal_analysis_base=p_base where id=p_post_id;
 end if;
 return changed;
end $$;
revoke all on function public.persist_food_photo_correction(uuid,uuid,uuid[],jsonb,jsonb,jsonb,uuid[],uuid[]) from public,anon,authenticated;
grant execute on function public.persist_food_photo_correction(uuid,uuid,uuid[],jsonb,jsonb,jsonb,uuid[],uuid[]) to service_role;

notify pgrst,'reload schema';
commit;
