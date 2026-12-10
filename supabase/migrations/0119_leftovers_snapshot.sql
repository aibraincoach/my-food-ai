-- A leftovers photo replaces the previous snapshot of the same served meal.
-- Refuse old worker rows without the explicit snapshot contract before mutation.
begin;
CREATE OR REPLACE FUNCTION public.apply_post_remainder(p_post_id uuid, p_job_id uuid, p_photo_id uuid, p_expected uuid[], p_items jsonb, p_reply text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare actual uuid[]; j public.jobs; v jsonb; old public.post_items; new_id uuid; n jsonb; old_kcal numeric;
begin
 perform 1 from public.posts where id=p_post_id for update;
 if not public.post_work_matches(p_post_id,p_job_id) then raise exception 'Not-eaten job no longer owns this meal' using errcode='PT409';end if;
 select * into j from public.jobs where id=p_job_id and post_id=p_post_id and kind='remainder' and status='running' for update;
 if not found then raise exception 'Not-eaten job not found' using errcode='42501';end if;
 if coalesce((j.payload->>'remainder_applied')::boolean,false) then return true;end if;
 if j.payload->>'remainder_photo_id' is distinct from p_photo_id::text then raise exception 'Leftovers job photo changed' using errcode='PT409';end if;
 if not exists(select 1 from public.post_media where id=p_photo_id and post_id=p_post_id and kind='photo' and not_eaten) then raise exception 'Not-eaten photo changed' using errcode='PT409';end if;
 select array_agg(id order by id) into actual from public.current_post_items where post_id=p_post_id;
 if actual is distinct from (select array_agg(x order by x) from unnest(p_expected) x) then raise exception 'Meal items changed during the not-eaten estimate' using errcode='PT409';end if;
 if jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items)<>cardinality(p_expected) or p_reply is null or length(p_reply)>4000 then raise exception 'Invalid not-eaten revision' using errcode='22023';end if;
 if (select count(distinct value->>'old_id') from jsonb_array_elements(p_items))<>cardinality(p_expected) then raise exception 'Duplicate not-eaten item' using errcode='22023';end if;
 for v in select value from jsonb_array_elements(p_items) loop
  select * into old from public.current_post_items where id=(v->>'old_id')::uuid and post_id=p_post_id;
  if not found or not (old.id=any(p_expected)) or (v->>'leftovers_snapshot')::boolean is distinct from true or (v->>'portion_grams') is null or (v->>'not_eaten_grams') is null or (v->>'portion_grams')::numeric<0 or (v->>'not_eaten_grams')::numeric<0 or (v->>'not_eaten_grams')::numeric>2147483647 or trunc((v->>'not_eaten_grams')::numeric) is distinct from (v->>'not_eaten_grams')::numeric or (v->>'portion_grams')::numeric+(v->>'not_eaten_grams')::numeric is distinct from old.portion_grams+coalesce(old.not_eaten_grams,0) then raise exception 'Invalid consumed difference' using errcode='22023';end if;
  select calories into old_kcal from public.item_nutrition where post_item_id=old.id;
  update public.post_items set superseded_at=clock_timestamp() where id=old.id;
  insert into public.post_items(post_id,name,portion_text,portion_grams,box,mask_path,confidence,source,supersedes,gtin,not_eaten_grams,not_eaten_calories,count_text,not_eaten_count_text)
   values(p_post_id,old.name,v->>'portion_text',(v->>'portion_grams')::numeric,old.box,old.mask_path,old.confidence,'model',old.id,old.gtin,(v->>'not_eaten_grams')::integer,case when v ? 'not_eaten_calories' then (v->>'not_eaten_calories')::numeric when coalesce(old.not_eaten_grams,0)>0 and old.not_eaten_calories is null then null when old.portion_grams>0 and old_kcal is not null then coalesce(old.not_eaten_calories,0)+old_kcal*((v->>'not_eaten_grams')::numeric-coalesce(old.not_eaten_grams,0))/old.portion_grams else old.not_eaten_calories end,v->>'count_text',v->>'not_eaten_count_text') returning id into new_id;
  n:=v->'nutrition';
  insert into public.item_nutrition(post_item_id,calories,protein_g,carbs_g,fat_g,fibre_g,sugar_g,sodium_mg,micronutrients,source_ref,food_category,record_description,record_data_type,resolution)
  select new_id,(n->>'calories')::numeric,(n->>'protein_g')::numeric,(n->>'carbs_g')::numeric,(n->>'fat_g')::numeric,(n->>'fibre_g')::numeric,(n->>'sugar_g')::numeric,(n->>'sodium_mg')::numeric,coalesce(n->'micronutrients','[]'::jsonb),n->>'source_ref',n->>'food_category',
   case when record_source.post_item_id is not null then record_source.record_description else n->>'record_description' end,
   case when record_source.post_item_id is not null then record_source.record_data_type else n->>'record_data_type' end,
   coalesce(nullif(n->'resolution','null'::jsonb),record_source.resolution)
  from (select 1) as one_row left join public.item_nutrition record_source
    on record_source.post_item_id=old.id and record_source.source_ref=n->>'source_ref';
 end loop;
 insert into public.post_comments(post_id,author,body) values(p_post_id,'model',p_reply);
 update public.jobs set payload=payload||jsonb_build_object('remainder_applied',true,'leftover_items',p_items,'leftover_reply',p_reply) where id=p_job_id;
 return true;
end $function$;

CREATE OR REPLACE FUNCTION public.apply_post_remainder(p_post_id uuid, p_job_id uuid, p_photo_id uuid, p_expected uuid[], p_items jsonb, p_message jsonb)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare actual uuid[]; j public.jobs; v jsonb; old public.post_items; new_id uuid; n jsonb; old_kcal numeric;
begin
 perform 1 from public.posts where id=p_post_id for update;
 if not public.post_work_matches(p_post_id,p_job_id) then raise exception 'Not-eaten job no longer owns this meal' using errcode='PT409';end if;
 select * into j from public.jobs where id=p_job_id and post_id=p_post_id and kind='remainder' and status='running' for update;
 if not found then raise exception 'Not-eaten job not found' using errcode='42501';end if;
 if coalesce((j.payload->>'remainder_applied')::boolean,false) then return true;end if;
 if j.payload->>'remainder_photo_id' is distinct from p_photo_id::text then raise exception 'Leftovers job photo changed' using errcode='PT409';end if;
 if not exists(select 1 from public.post_media where id=p_photo_id and post_id=p_post_id and kind='photo' and not_eaten) then raise exception 'Not-eaten photo changed' using errcode='PT409';end if;
 select array_agg(id order by id) into actual from public.current_post_items where post_id=p_post_id;
 if actual is distinct from (select array_agg(x order by x) from unnest(p_expected) x) then raise exception 'Meal items changed during the not-eaten estimate' using errcode='PT409';end if;
 if jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items)<>cardinality(p_expected) or p_message is null or octet_length(p_message::text)>100000 then raise exception 'Invalid not-eaten revision' using errcode='22023';end if;
 if (select count(distinct value->>'old_id') from jsonb_array_elements(p_items))<>cardinality(p_expected) then raise exception 'Duplicate not-eaten item' using errcode='22023';end if;
 for v in select value from jsonb_array_elements(p_items) loop
  select * into old from public.current_post_items where id=(v->>'old_id')::uuid and post_id=p_post_id;
  if not found or not (old.id=any(p_expected)) or (v->>'leftovers_snapshot')::boolean is distinct from true or (v->>'portion_grams') is null or (v->>'not_eaten_grams') is null or (v->>'portion_grams')::numeric<0 or (v->>'not_eaten_grams')::numeric<0 or (v->>'not_eaten_grams')::numeric>2147483647 or trunc((v->>'not_eaten_grams')::numeric) is distinct from (v->>'not_eaten_grams')::numeric or (v->>'portion_grams')::numeric+(v->>'not_eaten_grams')::numeric is distinct from old.portion_grams+coalesce(old.not_eaten_grams,0) then raise exception 'Invalid consumed difference' using errcode='22023';end if;
  select calories into old_kcal from public.item_nutrition where post_item_id=old.id;
  update public.post_items set superseded_at=clock_timestamp() where id=old.id;
  insert into public.post_items(post_id,name,portion_text,portion_grams,box,mask_path,confidence,source,supersedes,gtin,not_eaten_grams,not_eaten_calories,count_text,not_eaten_count_text)
   values(p_post_id,old.name,v->>'portion_text',(v->>'portion_grams')::numeric,old.box,old.mask_path,old.confidence,'model',old.id,old.gtin,(v->>'not_eaten_grams')::integer,case when v ? 'not_eaten_calories' then (v->>'not_eaten_calories')::numeric when coalesce(old.not_eaten_grams,0)>0 and old.not_eaten_calories is null then null when old.portion_grams>0 and old_kcal is not null then coalesce(old.not_eaten_calories,0)+old_kcal*((v->>'not_eaten_grams')::numeric-coalesce(old.not_eaten_grams,0))/old.portion_grams else old.not_eaten_calories end,v->>'count_text',v->>'not_eaten_count_text') returning id into new_id;
  n:=v->'nutrition';
  insert into public.item_nutrition(post_item_id,calories,protein_g,carbs_g,fat_g,fibre_g,sugar_g,sodium_mg,micronutrients,source_ref,food_category,record_description,record_data_type,resolution)
  select new_id,(n->>'calories')::numeric,(n->>'protein_g')::numeric,(n->>'carbs_g')::numeric,(n->>'fat_g')::numeric,(n->>'fibre_g')::numeric,(n->>'sugar_g')::numeric,(n->>'sodium_mg')::numeric,coalesce(n->'micronutrients','[]'::jsonb),n->>'source_ref',n->>'food_category',
   case when record_source.post_item_id is not null then record_source.record_description else n->>'record_description' end,
   case when record_source.post_item_id is not null then record_source.record_data_type else n->>'record_data_type' end,
   coalesce(nullif(n->'resolution','null'::jsonb),record_source.resolution)
  from (select 1) as one_row left join public.item_nutrition record_source
    on record_source.post_item_id=old.id and record_source.source_ref=n->>'source_ref';
 end loop;
 perform public.append_meal_summary(p_post_id,p_message);
 update public.jobs set payload=payload||jsonb_build_object('remainder_applied',true,'leftover_items',p_items,'leftover_message',p_message) where id=p_job_id;
 return true;
end $function$;
commit;
