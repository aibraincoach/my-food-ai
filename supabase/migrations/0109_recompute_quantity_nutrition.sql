-- #1401: one publication for a freshly resolved drink quantity and nutrition.
-- Additive only; no historical quantities or existing writer bodies are changed.
create function public.persist_recomputed_quantities(
 p_post_id uuid,p_job_id uuid,p_expected jsonb,p_nutrition jsonb,p_quantities jsonb
) returns void language plpgsql security definer set search_path=public,pg_temp as $$
declare expected_count integer; current_count integer; matched_count integer; row jsonb; item_id uuid;nutrient text;
begin
 -- Match the common post-before-job lock order and fence stale worker replies.
 perform 1 from public.posts where id=p_post_id for update;
 if not found then raise exception 'Recompute no longer owns meal' using errcode='PT409';end if;
 perform 1 from public.jobs where id=p_job_id and post_id=p_post_id and kind='recompute' and status='running' for update;
 if not found or not public.post_work_matches(p_post_id,p_job_id) then
  raise exception 'Recompute no longer owns meal' using errcode='PT409';
 end if;
 if jsonb_typeof(p_expected) is distinct from 'array' or jsonb_typeof(p_nutrition) is distinct from 'array'
 or jsonb_typeof(p_quantities) is distinct from 'array' then raise exception 'Recompute rows are required' using errcode='22023';end if;
 if jsonb_array_length(p_expected)>100 or jsonb_array_length(p_nutrition)>100 or jsonb_array_length(p_quantities)>100 then raise exception 'Too many recompute rows' using errcode='22023';end if;
 expected_count:=jsonb_array_length(p_expected);
 select count(*) into current_count from public.current_post_items where post_id=p_post_id;
 select count(*) into matched_count from public.current_post_items i where i.post_id=p_post_id and exists(
  select 1 from jsonb_array_elements(p_expected) e where (e->>'id')::uuid=i.id
   and e->>'name' is not distinct from i.name
   and (e->>'portion_grams')::numeric is not distinct from i.portion_grams
   and e->>'portion_text' is not distinct from i.portion_text);
 if current_count<>expected_count or matched_count<>expected_count
 or (select count(distinct e->>'id') from jsonb_array_elements(p_expected) e)<>expected_count then
  raise exception 'Recompute items changed' using errcode='PT409';
 end if;
 if (select count(distinct e->>'post_item_id') from jsonb_array_elements(p_nutrition) e)<>jsonb_array_length(p_nutrition)
 or (select count(distinct e->>'id') from jsonb_array_elements(p_quantities) e)<>jsonb_array_length(p_quantities) then
  raise exception 'Duplicate recompute row' using errcode='22023';
 end if;
 -- Validate the complete request before changing either table. Every quantity
 -- requires its matching nutrition; neither may name another post or revision.
 for row in select value from jsonb_array_elements(p_nutrition) loop
  item_id:=(row->>'post_item_id')::uuid;
  if jsonb_typeof(coalesce(row->'micronutrients','[]'::jsonb))<>'array' then raise exception 'Recompute micronutrients must be an array' using errcode='22023';end if;
  foreach nutrient in array array['calories','protein_g','carbs_g','fat_g','fibre_g','sugar_g','sodium_mg'] loop
   if (row->>nutrient)::numeric<0 or (row->>nutrient)::numeric in('NaN'::numeric,'Infinity'::numeric,'-Infinity'::numeric) then
    raise exception 'Invalid recompute nutrient: %',nutrient using errcode='22023';end if;
  end loop;
  if exists(select 1 from jsonb_array_elements(case when jsonb_typeof(row->'micronutrients')='array' then row->'micronutrients' else '[]'::jsonb end) entry
   where (entry->>'value')::numeric<0 or (entry->>'amount')::numeric<0
   or (entry->>'value')::numeric in('NaN'::numeric,'Infinity'::numeric,'-Infinity'::numeric)
   or (entry->>'amount')::numeric in('NaN'::numeric,'Infinity'::numeric,'-Infinity'::numeric)) then raise exception 'Invalid recompute micronutrient' using errcode='22023';end if;

  if not exists(select 1 from public.current_post_items where post_id=p_post_id and id=item_id) then
   raise exception 'Recompute nutrition item changed' using errcode='PT409';
  end if;
 end loop;
 for row in select value from jsonb_array_elements(p_quantities) loop
  item_id:=(row->>'id')::uuid;
  if not row ? 'portion_grams' or not row ? 'portion_text'
   or ((row->>'portion_grams')::numeric<0 or (row->>'portion_grams')::numeric>100000) or (row->>'portion_grams') in ('NaN','Infinity','-Infinity')
   or not exists(select 1 from jsonb_array_elements(p_nutrition) n where (n->>'post_item_id')::uuid=item_id) then
   raise exception 'Quantity requires valid matching nutrition' using errcode='22023';
  end if;
  update public.post_items set portion_grams=(row->>'portion_grams')::numeric,portion_text=row->>'portion_text'
   where id=item_id and post_id=p_post_id and superseded_at is null;
  if not found then raise exception 'Recompute quantity item changed' using errcode='PT409';end if;
 end loop;
 insert into public.item_nutrition
 select (jsonb_populate_record(null::public.item_nutrition,n)).* from jsonb_array_elements(p_nutrition) as entries(n) where true
 on conflict(post_item_id) do update set
  calories=excluded.calories,protein_g=excluded.protein_g,carbs_g=excluded.carbs_g,fat_g=excluded.fat_g,
  fibre_g=excluded.fibre_g,sugar_g=excluded.sugar_g,sodium_mg=excluded.sodium_mg,micronutrients=excluded.micronutrients,
  source_ref=excluded.source_ref,food_category=excluded.food_category,record_description=excluded.record_description,
  record_data_type=excluded.record_data_type,resolution=excluded.resolution;
end $$;
revoke all on function public.persist_recomputed_quantities(uuid,uuid,jsonb,jsonb,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.persist_recomputed_quantities(uuid,uuid,jsonb,jsonb,jsonb) to service_role;
