-- #1336. Unapplied0078 is replaced by0096 so replay follows0087/0090.
-- Only the main fresh writer is extracted; the other writers are a separate backlog.
begin;
set local statement_timeout='5s';set local lock_timeout='1s';
do $guard$ begin
 if to_regprocedure('public.write_identification_facts(uuid,uuid,text,text,boolean,boolean)') is null then raise exception '0096 requires0090' using errcode='22023';end if;
 if to_regprocedure('public.persist_operator_rematch(uuid,uuid,uuid[],jsonb)') is not null
 or to_regprocedure('public.write_item_nutrition(uuid,jsonb)') is not null then raise exception '0096 rematch/helper already exists' using errcode='22023';end if;
 if (select md5(prosrc) from pg_proc where oid=to_regprocedure('public.persist_analysis_initial(uuid,jsonb,text)')) is distinct from '45f795813f5f1b3030982c0273338378' then raise exception '0096 fresh writer changed' using errcode='22023';end if;
end $guard$;
create function public.write_item_nutrition(p_item_id uuid,p_nutrition jsonb)
returns void language sql set search_path=public,pg_temp as $nutrition$
    insert into public.item_nutrition(
      post_item_id, calories, protein_g, carbs_g, fat_g, fibre_g, sugar_g,
      sodium_mg, micronutrients, source_ref,food_category
    ,record_description,record_data_type,resolution)
  values (
      p_item_id,
      (p_nutrition ->> 'calories')::numeric,
      (p_nutrition ->> 'protein_g')::numeric,
      (p_nutrition ->> 'carbs_g')::numeric,
      (p_nutrition ->> 'fat_g')::numeric,
      (p_nutrition ->> 'fibre_g')::numeric,
      (p_nutrition ->> 'sugar_g')::numeric,
      (p_nutrition ->> 'sodium_mg')::numeric,
      coalesce(nullif(p_nutrition -> 'micronutrients', 'null'::jsonb), '[]'::jsonb),
      p_nutrition ->> 'source_ref', p_nutrition ->> 'food_category'
    ,
   p_nutrition->>'record_description', p_nutrition->>'record_data_type',
   nullif(p_nutrition->'resolution','null'::jsonb))
 -- Rematch rewrites a row; fresh analysis has a newly inserted item id, so this conflict cannot fire there.
 on conflict(post_item_id) do update set
 calories=excluded.calories,protein_g=excluded.protein_g,carbs_g=excluded.carbs_g,fat_g=excluded.fat_g,
 fibre_g=excluded.fibre_g,sugar_g=excluded.sugar_g,sodium_mg=excluded.sodium_mg,
 micronutrients=excluded.micronutrients,source_ref=excluded.source_ref,food_category=excluded.food_category,
 record_description=excluded.record_description,record_data_type=excluded.record_data_type,resolution=excluded.resolution;
$nutrition$;
revoke all on function public.write_item_nutrition(uuid,jsonb) from public,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public.persist_analysis_initial(p_post_id uuid, p_items jsonb, p_summary text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_item jsonb;
  v_item_id uuid;
begin
  if p_items is null or jsonb_typeof(p_items) <> 'array' then
    raise exception 'persist_analysis: items must be an array';
  end if;
  if p_summary is null then
    raise exception 'persist_analysis: summary is required';
  end if;

  -- Serialize retries for this post, including the first-comment check.
  perform 1 from public.posts where id = p_post_id for update;
  if not found then
    raise exception 'persist_analysis: post not found';
  end if;

  -- Nutrition is deleted by its ON DELETE CASCADE foreign key. Historical
  -- versions and user/correction replacements must survive an analysis retry.
  delete from public.post_items
  where post_id = p_post_id and source = 'model'
    and supersedes is null and superseded_at is null;

  for v_item in select value from jsonb_array_elements(p_items)
  loop
    if jsonb_typeof(v_item) <> 'object'
      or jsonb_typeof(v_item -> 'nutrition') is distinct from 'object' then
      raise exception 'persist_analysis: each item requires nutrition';
    end if;

    insert into public.post_items (
      post_id, name, portion_text, portion_grams, box, mask_path, confidence, source
    ) values (
      p_post_id, v_item ->> 'name', v_item ->> 'portion_text',
      (v_item ->> 'portion_grams')::numeric, nullif(v_item -> 'box', 'null'::jsonb),
      v_item ->> 'mask_path', (v_item ->> 'confidence')::numeric, 'model'
    ) returning id into v_item_id;

    perform public.write_item_nutrition(v_item_id,v_item->'nutrition');
  end loop;

  insert into public.post_comments (post_id, author, body)
  select p_post_id, 'model', p_summary
  where not exists (
    select 1 from public.post_comments where post_id = p_post_id and author = 'model'
  );

  update public.posts set status = 'ready' where id = p_post_id;
end;
$function$;

create function public.persist_operator_rematch(
 p_post_id uuid,p_job_id uuid,p_expected uuid[],p_items jsonb
) returns void language plpgsql security definer set search_path=public,pg_temp as $$
declare row jsonb; item_id uuid; grams numeric; actual uuid[]; expected uuid[]; nutrient text;
begin
 perform 1 from public.posts where id=p_post_id for update;
 if not found or not public.post_work_matches(p_post_id,p_job_id)
  or not exists(select 1 from public.jobs where id=p_job_id and post_id=p_post_id
   and kind='recompute' and status='running' and payload->>'operator'='rematch') then
  raise exception 'Rematch job no longer owns this meal' using errcode='PT409';
 end if;
 if p_expected is null or cardinality(p_expected)>100 or p_items is null
  or jsonb_typeof(p_items)<>'array' or jsonb_array_length(p_items)>100 then
  raise exception 'Invalid rematch snapshot' using errcode='22023';
 end if;
 select coalesce(array_agg(id order by id),'{}'::uuid[]) into actual from public.current_post_items where post_id=p_post_id;
 select coalesce(array_agg(id order by id),'{}'::uuid[]) into expected from unnest(p_expected) id;
 if actual is distinct from expected then raise exception 'Rematch items changed' using errcode='PT409';end if;
 if (select count(distinct value->>'post_item_id') from jsonb_array_elements(p_items))<>jsonb_array_length(p_items) then
  raise exception 'Duplicate rematch item' using errcode='22023';
 end if;
 for row in select value from jsonb_array_elements(p_items) loop
  item_id:=(row->>'post_item_id')::uuid;
  if item_id is null or not item_id=any(actual) or not (row?'portion_grams') then
   raise exception 'Rematch item is outside this meal' using errcode='22023';
  end if;
  grams:=(row->>'portion_grams')::numeric;
  if grams<0 or grams>100000 then raise exception 'Invalid rematch portion' using errcode='22023';end if;
  if jsonb_typeof(coalesce(row->'micronutrients','[]'::jsonb))<>'array' then raise exception 'Rematch micronutrients must be an array' using errcode='22023';end if;
  foreach nutrient in array array['calories','protein_g','carbs_g','fat_g','fibre_g','sugar_g','sodium_mg'] loop
   if (row->>nutrient)::numeric<0 or (row->>nutrient)::numeric in('NaN'::numeric,'Infinity'::numeric,'-Infinity'::numeric) then
    raise exception 'Negative or non-finite rematch nutrient: %',nutrient using errcode='22023';
   end if;
  end loop;
  if exists(select 1 from jsonb_array_elements(case when jsonb_typeof(row->'micronutrients')='array' then row->'micronutrients' else '[]'::jsonb end) entry
   where (entry->>'value')::numeric<0 or (entry->>'amount')::numeric<0
    or (entry->>'value')::numeric in('NaN'::numeric,'Infinity'::numeric,'-Infinity'::numeric)
    or (entry->>'amount')::numeric in('NaN'::numeric,'Infinity'::numeric,'-Infinity'::numeric)) then
   raise exception 'Negative or non-finite rematch nutrient: micronutrients' using errcode='22023';
  end if;
  update public.post_items set portion_grams=grams where id=item_id and post_id=p_post_id and superseded_at is null;
  perform public.write_item_nutrition(item_id,row);
 end loop;
end $$;
revoke all on function public.persist_operator_rematch(uuid,uuid,uuid[],jsonb) from public,anon,authenticated,service_role;
grant execute on function public.persist_operator_rematch(uuid,uuid,uuid[],jsonb) to service_role;
notify pgrst,'reload schema';
commit;
