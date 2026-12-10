-- #1537 typed row writer; caller casts and conflict semantics retained.
begin;
set local lock_timeout='1s';set local statement_timeout='5s';
do $guard$ declare row record; begin
 if exists(select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public'and p.proname='store_item_nutrition')then raise exception 'Shared helper already present; stop and reconcile';end if;
 for row in select * from(values ('public.apply_post_remainder(uuid,uuid,uuid,uuid[],jsonb,jsonb)','1e68c9700f6bc4d271eac7abf893e99d',true),('public.apply_post_remainder(uuid,uuid,uuid,uuid[],jsonb,text)','5381f549578fb1bafa5c990ccd5c2023',true),('public.copy_owned_post(uuid,timestamptz)','82010e0669e594398fb026ffda2e4ced',true),('public.copy_owned_saved_meal(uuid,timestamptz)','93f5d51020b38b17f6f7eae92979c19a',true),('public.correct_barcode_item(uuid,uuid,text,text,numeric,text,jsonb)','ce5addc37d40b12001bbb25c0955f8a4',true),('public.correct_barcode_item(uuid,uuid,text,text,numeric,text,jsonb,jsonb)','8f33a4756b61d08d0e3adbb9b728b998',true),('public.create_food_post(uuid,timestamptz,text,numeric,jsonb,jsonb)','8c61e04e00dc7633e95d6048871ab7fb',true),('public.edit_post_item_with_nutrition(uuid,uuid,text,uuid,text,numeric,jsonb,jsonb)','69ca222f7225de7da76d79f95ad698b9',true),('public.persist_analysis_initial(uuid,jsonb,jsonb)','aff64736d56743ae2ad908f00d2a4ce8',true),('public.persist_correction(uuid,uuid,uuid[],uuid,jsonb,jsonb)','8a7fd84a854b1206487d4afaedf1620c',true),('public.persist_correction(uuid,uuid,uuid[],uuid,jsonb,text)','5f14e78490271d4ba1890d52e582ce51',true),('public.persist_photo_correction(uuid,uuid,uuid[],jsonb,jsonb,jsonb)','26bb6b0ec2e39abaec288bd77e298ac0',true),('public.persist_photo_correction(uuid,uuid,uuid[],jsonb,text,jsonb)','58845c84de9415952136c08c60f444af',true),('public.persist_removed_rebuild(uuid,uuid,uuid[],uuid[],uuid[],jsonb,jsonb)','8a8fd87dd0b3ab46680a886acdcd9886',true),('public.persist_removed_rebuild(uuid,uuid,uuid[],uuid[],uuid[],jsonb,text)','37b9eed19ee4293b6df5bfda8347eaa8',true),('public.write_item_nutrition(uuid,jsonb)','94bffe296c8458c46e7cb6d01ab0ac6c',false))v(signature,body_md5,definer)loop
  if not exists(select 1 from pg_proc where oid=to_regprocedure(row.signature)and md5(prosrc)=row.body_md5 and prosecdef=row.definer and proowner=(select oid from pg_roles where rolname=current_user))then raise exception 'Writer source/owner/security drift: %',row.signature;end if;
 end loop;
 if exists(select 1 from pg_trigger where tgrelid='public.item_nutrition'::regclass and not tgisinternal and (tgtype&1)=0 and (tgtype&16)<>0)then raise exception 'Statement UPDATE trigger requires explicit parity review';end if;
 if exists(select 1 from pg_default_acl d cross join lateral aclexplode(d.defaclacl)a left join pg_roles r on r.oid=a.grantee
  where d.defaclrole=(select oid from pg_roles where rolname=current_user)and d.defaclobjtype='f'and(d.defaclnamespace=0 or d.defaclnamespace='public'::regnamespace)
  and a.grantee<>d.defaclrole and a.grantee<>0 and coalesce(r.rolname,'') not in('anon','authenticated','service_role'))then raise exception 'Additional helper default grants require reviewed packet';end if;
end $guard$;
create function public.store_item_nutrition(
  p_post_item_id uuid,
  p_calories numeric,
  p_protein_g numeric,
  p_carbs_g numeric,
  p_fat_g numeric,
  p_fibre_g numeric,
  p_sugar_g numeric,
  p_sodium_mg numeric,
  p_micronutrients jsonb,
  p_source_ref text,
  p_food_category text,
  p_record_description text,
  p_record_data_type text,
  p_resolution jsonb,
  p_replace boolean) returns void
language plpgsql volatile security invoker set search_path=public,pg_temp as $shared_writer$
begin
 if p_replace is null then raise exception 'Explicit conflict mode required' using errcode='22023';end if;
 insert into public.item_nutrition(post_item_id,calories,protein_g,carbs_g,fat_g,fibre_g,sugar_g,sodium_mg,micronutrients,source_ref,food_category,record_description,record_data_type,resolution)
 values (p_post_item_id,p_calories,p_protein_g,p_carbs_g,p_fat_g,p_fibre_g,p_sugar_g,p_sodium_mg,p_micronutrients,p_source_ref,p_food_category,p_record_description,p_record_data_type,p_resolution)
 on conflict(post_item_id)do update set calories=excluded.calories,protein_g=excluded.protein_g,carbs_g=excluded.carbs_g,fat_g=excluded.fat_g,fibre_g=excluded.fibre_g,sugar_g=excluded.sugar_g,sodium_mg=excluded.sodium_mg,micronutrients=excluded.micronutrients,source_ref=excluded.source_ref,food_category=excluded.food_category,record_description=excluded.record_description,record_data_type=excluded.record_data_type,resolution=excluded.resolution where p_replace;
 if not found then raise exception 'duplicate key value violates unique constraint item_nutrition_pkey' using errcode='23505',constraint='item_nutrition_pkey',table='item_nutrition',schema='public';end if;
end;
$shared_writer$;
revoke all on function public.store_item_nutrition(uuid,numeric,numeric,numeric,numeric,numeric,numeric,numeric,jsonb,text,text,text,text,jsonb,boolean) from public,anon,authenticated,service_role;
create or replace function public.apply_post_remainder(p_post_id uuid, p_job_id uuid, p_photo_id uuid, p_expected uuid[], p_items jsonb, p_message jsonb)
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
  if not found or not (old.id=any(p_expected)) or (v->>'portion_grams')::numeric<0 or (v->>'not_eaten_grams')::numeric<coalesce(old.not_eaten_grams,0) or (v->>'portion_grams')::numeric+(v->>'not_eaten_grams')::numeric is distinct from old.portion_grams+coalesce(old.not_eaten_grams,0) then raise exception 'Invalid consumed difference' using errcode='22023';end if;
  select calories into old_kcal from public.item_nutrition where post_item_id=old.id;
  update public.post_items set superseded_at=clock_timestamp() where id=old.id;
  insert into public.post_items(post_id,name,portion_text,portion_grams,box,mask_path,confidence,source,supersedes,gtin,not_eaten_grams,not_eaten_calories,count_text,not_eaten_count_text)
   values(p_post_id,old.name,v->>'portion_text',(v->>'portion_grams')::numeric,old.box,old.mask_path,old.confidence,'model',old.id,old.gtin,(v->>'not_eaten_grams')::integer,case when v ? 'not_eaten_calories' then (v->>'not_eaten_calories')::numeric when coalesce(old.not_eaten_grams,0)>0 and old.not_eaten_calories is null then null when old.portion_grams>0 and old_kcal is not null then coalesce(old.not_eaten_calories,0)+old_kcal*((v->>'not_eaten_grams')::numeric-coalesce(old.not_eaten_grams,0))/old.portion_grams else old.not_eaten_calories end,v->>'count_text',v->>'not_eaten_count_text') returning id into new_id;
  n:=v->'nutrition';
  perform public.store_item_nutrition(new_id,
      (n->>'calories')::numeric,
      (n->>'protein_g')::numeric,
      (n->>'carbs_g')::numeric,
      (n->>'fat_g')::numeric,
      (n->>'fibre_g')::numeric,
      (n->>'sugar_g')::numeric,
      (n->>'sodium_mg')::numeric,
      coalesce(n->'micronutrients','[]'::jsonb),
      n->>'source_ref',
      n->>'food_category',
      case when record_source.post_item_id is not null then record_source.record_description else n->>'record_description' end,
      case when record_source.post_item_id is not null then record_source.record_data_type else n->>'record_data_type' end,
      coalesce(nullif(n->'resolution','null'::jsonb),record_source.resolution), false) from (select 1) as one_row left join public.item_nutrition record_source
    on record_source.post_item_id=old.id and record_source.source_ref=n->>'source_ref';
 end loop;
 perform public.append_meal_summary(p_post_id,p_message);
 update public.jobs set payload=payload||jsonb_build_object('remainder_applied',true,'leftover_items',p_items,'leftover_message',p_message) where id=p_job_id;
 return true;
end $function$;

create or replace function public.apply_post_remainder(p_post_id uuid, p_job_id uuid, p_photo_id uuid, p_expected uuid[], p_items jsonb, p_reply text)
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
  if not found or not (old.id=any(p_expected)) or (v->>'portion_grams')::numeric<0 or (v->>'not_eaten_grams')::numeric<coalesce(old.not_eaten_grams,0) or (v->>'portion_grams')::numeric+(v->>'not_eaten_grams')::numeric is distinct from old.portion_grams+coalesce(old.not_eaten_grams,0) then raise exception 'Invalid consumed difference' using errcode='22023';end if;
  select calories into old_kcal from public.item_nutrition where post_item_id=old.id;
  update public.post_items set superseded_at=clock_timestamp() where id=old.id;
  insert into public.post_items(post_id,name,portion_text,portion_grams,box,mask_path,confidence,source,supersedes,gtin,not_eaten_grams,not_eaten_calories,count_text,not_eaten_count_text)
   values(p_post_id,old.name,v->>'portion_text',(v->>'portion_grams')::numeric,old.box,old.mask_path,old.confidence,'model',old.id,old.gtin,(v->>'not_eaten_grams')::integer,case when v ? 'not_eaten_calories' then (v->>'not_eaten_calories')::numeric when coalesce(old.not_eaten_grams,0)>0 and old.not_eaten_calories is null then null when old.portion_grams>0 and old_kcal is not null then coalesce(old.not_eaten_calories,0)+old_kcal*((v->>'not_eaten_grams')::numeric-coalesce(old.not_eaten_grams,0))/old.portion_grams else old.not_eaten_calories end,v->>'count_text',v->>'not_eaten_count_text') returning id into new_id;
  n:=v->'nutrition';
  perform public.store_item_nutrition(new_id,
      (n->>'calories')::numeric,
      (n->>'protein_g')::numeric,
      (n->>'carbs_g')::numeric,
      (n->>'fat_g')::numeric,
      (n->>'fibre_g')::numeric,
      (n->>'sugar_g')::numeric,
      (n->>'sodium_mg')::numeric,
      coalesce(n->'micronutrients','[]'::jsonb),
      n->>'source_ref',
      n->>'food_category',
      case when record_source.post_item_id is not null then record_source.record_description else n->>'record_description' end,
      case when record_source.post_item_id is not null then record_source.record_data_type else n->>'record_data_type' end,
      coalesce(nullif(n->'resolution','null'::jsonb),record_source.resolution), false) from (select 1) as one_row left join public.item_nutrition record_source
    on record_source.post_item_id=old.id and record_source.source_ref=n->>'source_ref';
 end loop;
 insert into public.post_comments(post_id,author,body) values(p_post_id,'model',p_reply);
 update public.jobs set payload=payload||jsonb_build_object('remainder_applied',true,'leftover_items',p_items,'leftover_reply',p_reply) where id=p_job_id;
 return true;
end $function$;

create or replace function public.copy_owned_post(p_post_id uuid, p_eaten_at timestamp with time zone)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare v_source public.posts; v_copy uuid; v_item uuid; v_row record;
begin
 if p_eaten_at is null or p_eaten_at>now()+interval '5 minutes' then raise exception 'Invalid time eaten' using errcode='22023'; end if;
 select * into v_source from public.posts where id=p_post_id and user_id=auth.uid() and status='ready' for update;
 if not found then raise exception 'Meal not found' using errcode='42501'; end if;
 if not exists(select 1 from public.current_post_items where post_id=p_post_id) then raise exception 'No meal items to copy' using errcode='22023'; end if;
 insert into public.posts(user_id,caption,eaten_at,status,analysis_initialized_at,source_post_id)
 values(auth.uid(),v_source.caption,p_eaten_at,'ready',clock_timestamp(),p_post_id) returning id into v_copy;
 for v_row in select i.name,i.portion_grams,i.portion_text,n.* from public.current_post_items i left join public.item_nutrition n on n.post_item_id=i.id where i.post_id=p_post_id order by i.created_at,i.id loop
  insert into public.post_items(post_id,name,portion_grams,portion_text,source) values(v_copy,v_row.name,v_row.portion_grams,v_row.portion_text,'user') returning id into v_item;
  perform public.store_item_nutrition(v_item,
      v_row.calories,
      v_row.protein_g,
      v_row.carbs_g,
      v_row.fat_g,
      v_row.fibre_g,
      v_row.sugar_g,
      v_row.sodium_mg,
      v_row.micronutrients,
      v_row.source_ref,
      v_row.food_category,
      v_row.record_description,
      v_row.record_data_type,
      v_row.resolution || jsonb_build_object('source','copied'), false);
 end loop;
 insert into public.intake_logs(user_id,kind,amount,ml,label,post_id,logged_at)
 select auth.uid(),kind,amount,ml,label,v_copy,p_eaten_at from public.intake_logs where post_id=p_post_id and user_id=auth.uid() and source='sheet';
 update public.saved_meals set last_logged_at=clock_timestamp() where user_id=auth.uid() and source_post_id=p_post_id;
 -- A retryable hydration/card repair is committed with the copy. Losing the
 -- following HTTP response or sync call cannot strand a successful meal copy.
 if not exists(select 1 from public.intake_logs where post_id=v_copy and source='sheet') then
  insert into public.jobs(post_id,kind,priority,status,payload)
  values(v_copy,'recompute',100,'queued','{"reason":"drink_sync"}'::jsonb);
 end if;
 return v_copy;
end $function$;

create or replace function public.copy_owned_saved_meal(p_id uuid, p_eaten_at timestamp with time zone)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare v_saved public.saved_meals; v_post uuid; v_item uuid; v_row jsonb; v_n jsonb;
begin
 if p_eaten_at is null or p_eaten_at>now()+interval '5 minutes' then raise exception 'Invalid time eaten' using errcode='22023'; end if;
 select * into v_saved from public.saved_meals where id=p_id and user_id=auth.uid() for update;
 if not found then raise exception 'Saved meal not found' using errcode='42501'; end if;
 insert into public.posts(user_id,caption,eaten_at,status,analysis_initialized_at,source_post_id)
 values(auth.uid(),v_saved.name,p_eaten_at,'ready',clock_timestamp(),v_saved.source_post_id) returning id into v_post;
 for v_row in select value from jsonb_array_elements(v_saved.items) loop
  insert into public.post_items(post_id,name,portion_grams,portion_text,source)
  values(v_post,v_row->>'name',(v_row->>'portion_grams')::numeric,v_row->>'portion_text','user') returning id into v_item;
  v_n:=v_row->'nutrition';
  perform public.store_item_nutrition(v_item,
      (v_n->>'calories')::numeric,
      (v_n->>'protein_g')::numeric,
      (v_n->>'carbs_g')::numeric,
      (v_n->>'fat_g')::numeric,
      (v_n->>'fibre_g')::numeric,
      (v_n->>'sugar_g')::numeric,
      (v_n->>'sodium_mg')::numeric,
      coalesce(v_n->'micronutrients','[]'::jsonb),
      v_n->>'source_ref',
      v_n->>'food_category',
      v_n->>'record_description',
      v_n->>'record_data_type',
      nullif(v_n->'resolution','null'::jsonb) || jsonb_build_object('source','copied'), false);
 end loop;
 -- Restore authoritative sheet intake even after the source post was deleted.
 insert into public.intake_logs(user_id,kind,amount,ml,label,post_id,logged_at)
 select auth.uid(),value->>'kind',(value->>'amount')::integer,(value->>'ml')::integer,value->>'label',v_post,p_eaten_at
 from jsonb_array_elements(v_saved.drinks) where value->>'source'='sheet';
 update public.saved_meals set last_logged_at=clock_timestamp() where id=p_id;
 -- A retryable hydration/card repair is committed with the copy. Losing the
 -- following HTTP response or sync call cannot strand a successful meal copy.
 if not exists(select 1 from public.intake_logs where post_id=v_post and source='sheet') then
  insert into public.jobs(post_id,kind,priority,status,payload)
  values(v_post,'recompute',100,'queued','{"reason":"drink_sync"}'::jsonb);
 end if;
 return v_post;
end $function$;

create or replace function public.correct_barcode_item(p_post uuid, p_user uuid, p_gtin text, p_name text, p_amount numeric, p_unit text, p_nutrition jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare old public.post_items; fresh uuid;
begin
 perform 1 from public.posts where id=p_post and user_id=p_user and analysis_initialized_at is not null for update;
 if not found then raise exception 'Post not found' using errcode='42501'; end if;
 select * into old from public.post_items where post_id=p_post and superseded_at is null and gtin=p_gtin for update;
 if not found then raise exception 'Product changed' using errcode='PT409'; end if;
 if p_unit not in ('g','ml') or p_amount is null or p_amount<=0 or p_amount>100000 or char_length(p_name) not between 1 and 80 then raise exception 'Invalid product' using errcode='22023'; end if;
 update public.post_items set superseded_at=now() where id=old.id;
 insert into public.post_items(post_id,name,portion_text,portion_grams,box,mask_path,confidence,source,supersedes,gtin)
 values(p_post,p_name,trim_scale(p_amount)::text||' '||p_unit,case when p_unit='g' then p_amount else null end,old.box,old.mask_path,old.confidence,'user',old.id,p_gtin) returning id into fresh;
 perform public.store_item_nutrition(fresh,
      (p_nutrition->>'calories')::numeric,
      (p_nutrition->>'protein_g')::numeric,
      (p_nutrition->>'carbs_g')::numeric,
      (p_nutrition->>'fat_g')::numeric,
      (p_nutrition->>'fibre_g')::numeric,
      (p_nutrition->>'sugar_g')::numeric,
      (p_nutrition->>'sodium_mg')::numeric,
      coalesce(p_nutrition->'micronutrients','[]'),
      p_nutrition->>'source_ref',
      p_nutrition->>'food_category',
      p_nutrition->>'record_description',
      p_nutrition->>'record_data_type',
      nullif(p_nutrition->'resolution','null'::jsonb), false);
 update public.posts set status='queued',fail_reason=null where id=p_post;
 insert into public.jobs(post_id,kind,priority,status) select p_post,'recompute',100,'queued' where not exists(select 1 from public.jobs where post_id=p_post and kind='recompute' and status='queued');
 insert into public.post_comments(post_id,author,body) values(p_post,'model','Product corrected to '||p_name||'.');
 return fresh;
end $function$;

create or replace function public.correct_barcode_item(p_post uuid, p_user uuid, p_gtin text, p_name text, p_amount numeric, p_unit text, p_nutrition jsonb, p_message jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare old public.post_items; fresh uuid;
begin
 perform 1 from public.posts where id=p_post and user_id=p_user and analysis_initialized_at is not null for update;
 if not found then raise exception 'Post not found' using errcode='42501'; end if;
 select * into old from public.post_items where post_id=p_post and superseded_at is null and gtin=p_gtin for update;
 if not found then raise exception 'Product changed' using errcode='PT409'; end if;
 if p_unit not in ('g','ml') or p_amount is null or p_amount<=0 or p_amount>100000 or char_length(p_name) not between 1 and 80 then raise exception 'Invalid product' using errcode='22023'; end if;
 update public.post_items set superseded_at=now() where id=old.id;
 insert into public.post_items(post_id,name,portion_text,portion_grams,box,mask_path,confidence,source,supersedes,gtin)
 values(p_post,p_name,trim_scale(p_amount)::text||' '||p_unit,case when p_unit='g' then p_amount else null end,old.box,old.mask_path,old.confidence,'user',old.id,p_gtin) returning id into fresh;
 perform public.store_item_nutrition(fresh,
      (p_nutrition->>'calories')::numeric,
      (p_nutrition->>'protein_g')::numeric,
      (p_nutrition->>'carbs_g')::numeric,
      (p_nutrition->>'fat_g')::numeric,
      (p_nutrition->>'fibre_g')::numeric,
      (p_nutrition->>'sugar_g')::numeric,
      (p_nutrition->>'sodium_mg')::numeric,
      coalesce(p_nutrition->'micronutrients','[]'),
      p_nutrition->>'source_ref',
      p_nutrition->>'food_category',
      p_nutrition->>'record_description',
      p_nutrition->>'record_data_type',
      nullif(p_nutrition->'resolution','null'::jsonb), false);
 update public.posts set status='queued',fail_reason=null where id=p_post;
 insert into public.jobs(post_id,kind,priority,status) select p_post,'recompute',100,'queued' where not exists(select 1 from public.jobs where post_id=p_post and kind='recompute' and status='queued');
 if p_message->>'code' is distinct from 'productCorrected' or p_message#>>'{values,name}' is distinct from p_name then raise exception 'Invalid product note' using errcode='22023';end if;
 insert into public.post_comments(post_id,author,message) values(p_post,'model',p_message);
 return fresh;
end $function$;

create or replace function public.create_food_post(p_user_id uuid, p_eaten_at timestamp with time zone, p_name text, p_grams numeric, p_nutrition jsonb, p_photo jsonb DEFAULT NULL::jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_name text := btrim(coalesce(p_name, ''));
  v_post uuid;
  v_item uuid;
  v_cleanup_status text;
  v_cleanup_due timestamptz;
  v_unit text := coalesce(p_nutrition->>'portion_unit', 'g');
  v_portion_text text;
  v_gtin text := p_nutrition->>'gtin';
begin
  if length(v_name) = 0 or length(v_name) > 160 then raise exception 'Name must contain 1 to 160 characters' using errcode = '22023'; end if;
  if p_grams is null or p_grams <= 0 or p_grams > 100000 then raise exception 'Portion must be between 0 and 100000 grams' using errcode = '22023'; end if;
  if p_nutrition is null or jsonb_typeof(p_nutrition) <> 'object' then raise exception 'Nutrition is required' using errcode = '22023'; end if;
  if v_gtin is not null and v_gtin !~ '^[0-9]{14}$' then raise exception 'Invalid barcode' using errcode = '22023'; end if;
  if v_unit not in ('g', 'ml', 'serving') then raise exception 'Invalid portion unit' using errcode = '22023'; end if;
  if p_eaten_at is null or p_eaten_at > now() + interval '5 minutes' then raise exception 'Invalid time eaten' using errcode = '22023'; end if;
  if not exists (select 1 from public.profiles where id = p_user_id) then raise exception 'User not found' using errcode = '42501'; end if;
  if p_photo is not null then
    if jsonb_typeof(p_photo) <> 'object'
       or coalesce(p_photo->>'path', '') !~ ('^' || p_user_id::text || '/[0-9a-f-]{36}/0[.]jpg$')
       or coalesce((p_photo->>'width')::int, 0) not between 1 and 4096
       or coalesce((p_photo->>'height')::int, 0) not between 1 and 4096 then
      raise exception 'Invalid pack photo' using errcode = '22023';
    end if;
    if not exists (select 1 from storage.objects where bucket_id = 'media' and name = p_photo->>'path')
       or not exists (select 1 from storage.objects where bucket_id = 'media' and name = regexp_replace(p_photo->>'path', '[.]jpg$', '.feed.jpg')) then
      raise exception 'Pack photo upload is incomplete' using errcode = '22023';
    end if;
  end if;
  if p_photo is not null then
    perform pg_advisory_xact_lock(hashtextextended(p_photo->>'path', 0));
    select m.post_id into v_post from public.post_media m join public.posts p on p.id=m.post_id
      where m.storage_path=p_photo->>'path' and p.user_id=p_user_id limit 1;
    if found then return v_post; end if;
    select status,run_after into v_cleanup_status,v_cleanup_due from public.jobs
      where kind='media_cleanup' and payload->>'owner_id'=p_user_id::text
        and payload->>'deleted_post_id'=split_part(p_photo->>'path','/',2)
      for update;
    if not found or (v_cleanup_status<>'queued' or v_cleanup_due<=clock_timestamp()) then
      raise exception 'Pack photo expired; choose the photo again' using errcode='22023';
    end if;
  end if;
  v_portion_text := case
    when v_unit = 'serving' then trim_scale(p_grams)::text || case when p_grams = 1 then ' serving' else ' servings' end
    else trim_scale(p_grams)::text || ' ' || v_unit
  end;
  v_post:=case when p_photo is null then gen_random_uuid() else split_part(p_photo->>'path','/',2)::uuid end;
  insert into public.posts (id, user_id, caption, eaten_at, status, analysis_initialized_at)
  values (v_post, p_user_id, v_name, p_eaten_at, 'ready', clock_timestamp());
  insert into public.post_items (post_id, name, portion_text, portion_grams, source, gtin)
  values (v_post, v_name, v_portion_text, case when v_unit = 'g' then p_grams else null end, 'user', v_gtin) returning id into v_item;
  perform public.store_item_nutrition(v_item,
      (p_nutrition->>'calories')::numeric,
      (p_nutrition->>'protein_g')::numeric,
      (p_nutrition->>'carbs_g')::numeric,
      (p_nutrition->>'fat_g')::numeric,
      (p_nutrition->>'fibre_g')::numeric,
      (p_nutrition->>'sugar_g')::numeric,
      (p_nutrition->>'sodium_mg')::numeric,
      coalesce(p_nutrition->'micronutrients', '[]'::jsonb),
      p_nutrition->>'source_ref',
      p_nutrition->>'food_category',
      p_nutrition->>'record_description',
      p_nutrition->>'record_data_type',
      nullif(p_nutrition->'resolution','null'::jsonb), false);
  if p_photo is not null then
    insert into public.post_media(post_id, storage_path, position, width, height, kind)
    values (v_post, p_photo->>'path', 0, (p_photo->>'width')::int, (p_photo->>'height')::int, 'photo');
  end if;
  return v_post;
end;
$function$;

create or replace function public.edit_post_item_with_nutrition(p_post_id uuid, p_user_id uuid, p_action text, p_item_id uuid, p_name text, p_portion_grams numeric, p_box jsonb, p_nutrition jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare v_new uuid;
begin
  if p_action = 'remove' or p_nutrition is null or jsonb_typeof(p_nutrition) <> 'object' then
    raise exception 'Selected food nutrition is required' using errcode = '22023';
  end if;
  v_new := public.edit_post_item(p_post_id, p_user_id, p_action, p_item_id, p_name, p_portion_grams, p_box);
  perform public.store_item_nutrition(v_new,
      (p_nutrition->>'calories')::numeric,
      (p_nutrition->>'protein_g')::numeric,
      (p_nutrition->>'carbs_g')::numeric,
      (p_nutrition->>'fat_g')::numeric,
      (p_nutrition->>'fibre_g')::numeric,
      (p_nutrition->>'sugar_g')::numeric,
      (p_nutrition->>'sodium_mg')::numeric,
      coalesce(p_nutrition->'micronutrients','[]'::jsonb),
      p_nutrition->>'source_ref',
      p_nutrition->>'food_category',
      p_nutrition->>'record_description',
      p_nutrition->>'record_data_type',
      nullif(p_nutrition->'resolution','null'::jsonb), false);
  return v_new;
end;
$function$;

create or replace function public.persist_analysis_initial(p_post_id uuid, p_items jsonb, p_message jsonb)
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
  if p_message is null then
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

    perform public.store_item_nutrition(v_item_id,
      (v_item #>> '{nutrition,calories}')::numeric,
      (v_item #>> '{nutrition,protein_g}')::numeric,
      (v_item #>> '{nutrition,carbs_g}')::numeric,
      (v_item #>> '{nutrition,fat_g}')::numeric,
      (v_item #>> '{nutrition,fibre_g}')::numeric,
      (v_item #>> '{nutrition,sugar_g}')::numeric,
      (v_item #>> '{nutrition,sodium_mg}')::numeric,
      coalesce(nullif(v_item #> '{nutrition,micronutrients}', 'null'::jsonb), '[]'::jsonb),
      v_item #>> '{nutrition,source_ref}',
      v_item #>> '{nutrition,food_category}',
      v_item#>>'{nutrition,record_description}',
      v_item#>>'{nutrition,record_data_type}',
      nullif(v_item#>'{nutrition,resolution}','null'::jsonb), false);
  end loop;

  perform public.append_meal_summary(p_post_id,p_message);

  update public.posts set status = 'ready' where id = p_post_id;
end;
$function$;

create or replace function public.persist_correction(p_post_id uuid, p_job_id uuid, p_expected uuid[], p_through uuid, p_items jsonb, p_message jsonb)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare expected uuid[]; actual uuid[]; row jsonb; new_id uuid; prior uuid;
  v_payload jsonb; v_sequence bigint; v_applied uuid[]; v_pending uuid[];
begin
 perform 1 from public.posts where id=p_post_id for update;
 if not found then raise exception 'Post missing' using errcode='42501'; end if;
 if not public.post_work_matches(p_post_id,p_job_id) then raise exception 'Correction job no longer owns this meal' using errcode='PT409';end if;
 if exists(select 1 from public.jobs where id=p_job_id and post_id=p_post_id and coalesce((payload->>'correction_applied')::boolean,false)) then return false; end if;
 if not exists(select 1 from public.jobs where id=p_job_id and post_id=p_post_id and kind='correct' and status='running') then raise exception 'Correction job missing' using errcode='22023'; end if;
 select payload into v_payload from public.jobs where id=p_job_id;
 select coalesce(max((payload->>'correction_sequence')::bigint),0) into v_sequence
   from public.jobs where post_id=p_post_id and kind='correct' and payload->>'correction_applied'='true';
 if v_payload ? 'correction_from_sequence' and (v_payload->>'correction_from_sequence')::bigint is distinct from v_sequence then
   raise exception 'Correction progress changed during the model call' using errcode='PT409';
 end if;
 select coalesce(array_agg(distinct value::uuid),array[]::uuid[]) into v_applied
   from public.jobs j cross join lateral jsonb_array_elements_text(coalesce(j.payload->'correction_pending_ids','[]'::jsonb))
   where j.post_id=p_post_id and j.kind='correct' and j.payload->>'correction_applied'='true';
 if v_payload ? 'correction_pending_ids' then
   select array_agg(value::uuid) into v_pending from jsonb_array_elements_text(v_payload->'correction_pending_ids');
 else
   -- Backward-compatible callers (including the question wrapper) retain the
   -- six-argument RPC. New workers always record their exact pending set.
   select array_agg(c.id order by c.created_at,c.id) into v_pending from public.post_comments c
     join public.post_comments last_comment on last_comment.id=p_through
     where c.post_id=p_post_id and c.author='user' and (c.created_at,c.id)<=(last_comment.created_at,last_comment.id)
       and not(c.id=any(v_applied));
 end if;
 if coalesce(cardinality(v_pending),0)=0 or not(p_through=any(v_pending)) or v_pending && v_applied then
   raise exception 'Correction message range is stale' using errcode='PT409';
 end if;
 if exists(select 1 from unnest(v_pending) as pending(id) where not exists(select 1 from public.post_comments c where c.id=pending.id and c.post_id=p_post_id and c.author='user')) then
   raise exception 'Correction message does not belong to post' using errcode='22023';
 end if;
 select array_agg(id order by id) into actual from public.current_post_items where post_id=p_post_id;
 select array_agg(id order by id) into expected from unnest(p_expected) id;
 if actual is distinct from expected then raise exception 'Items changed during correction' using errcode='PT409'; end if;
 if not exists(select 1 from public.post_comments where id=p_through and post_id=p_post_id and author='user') then raise exception 'Comment missing' using errcode='22023'; end if;
 if jsonb_typeof(p_items)<>'array' or p_message is null then raise exception 'Invalid correction' using errcode='22023'; end if;
 update public.post_items set superseded_at=now() where post_id=p_post_id and superseded_at is null;
 for row in select value from jsonb_array_elements(p_items) loop
  prior := nullif(row->>'supersedes','')::uuid;
  if prior is not null and not (prior=any(coalesce(p_expected,array[]::uuid[]))) then raise exception 'Invalid prior item' using errcode='22023'; end if;
  insert into public.post_items(post_id,name,portion_text,portion_grams,box,mask_path,source,supersedes)
  values(p_post_id,row->>'name',row->>'portion_text',(row->>'portion_grams')::numeric,nullif(row->'box','null'::jsonb),row->>'mask_path','model',prior) returning id into new_id;
  perform public.store_item_nutrition(new_id,
      (row#>>'{nutrition,calories}')::numeric,
      (row#>>'{nutrition,protein_g}')::numeric,
      (row#>>'{nutrition,carbs_g}')::numeric,
      (row#>>'{nutrition,fat_g}')::numeric,
      (row#>>'{nutrition,fibre_g}')::numeric,
      (row#>>'{nutrition,sugar_g}')::numeric,
      (row#>>'{nutrition,sodium_mg}')::numeric,
      coalesce(row#>'{nutrition,micronutrients}','[]'::jsonb),
      row#>>'{nutrition,source_ref}',
      row#>>'{nutrition,food_category}',
      case when record_source.post_item_id is not null then record_source.record_description else row#>>'{nutrition,record_description}' end,
      case when record_source.post_item_id is not null then record_source.record_data_type else row#>>'{nutrition,record_data_type}' end,
      coalesce(nullif(row#>'{nutrition,resolution}','null'::jsonb),record_source.resolution), false) from (select 1) as one_row left join public.item_nutrition record_source
    on record_source.post_item_id=prior and record_source.source_ref=row#>>'{nutrition,source_ref}';
 end loop;
 perform public.append_meal_summary(p_post_id,p_message);
 update public.jobs set payload=payload||jsonb_build_object('correction_applied',true,'correction_sequence',v_sequence+1,
   'correction_through',p_through,'correction_pending_ids',to_jsonb(v_pending)) where id=p_job_id;
 -- A newly committed correction supersedes an earlier recompute failure.
 -- Idempotent replays return above, so an old completion cannot clear a newer failure.
 update public.posts set status='processing',fail_reason=null where id=p_post_id;
 if exists(select 1 from public.post_comments where post_id=p_post_id and author='user' and not(id=any(v_applied||v_pending))) then
  insert into public.jobs(post_id,kind,priority,status) select p_post_id,'correct',100,'queued'
   where not exists(select 1 from public.jobs where post_id=p_post_id and kind='correct' and status='queued');
  update public.posts set status='queued' where id=p_post_id;
 end if;
 return true;
end;
$function$;

create or replace function public.persist_correction(p_post_id uuid, p_job_id uuid, p_expected uuid[], p_through uuid, p_items jsonb, p_reply text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare expected uuid[]; actual uuid[]; row jsonb; new_id uuid; prior uuid;
  v_payload jsonb; v_sequence bigint; v_applied uuid[]; v_pending uuid[];
begin
 perform 1 from public.posts where id=p_post_id for update;
 if not found then raise exception 'Post missing' using errcode='42501'; end if;
 if not public.post_work_matches(p_post_id,p_job_id) then raise exception 'Correction job no longer owns this meal' using errcode='PT409';end if;
 if exists(select 1 from public.jobs where id=p_job_id and post_id=p_post_id and coalesce((payload->>'correction_applied')::boolean,false)) then return false; end if;
 if not exists(select 1 from public.jobs where id=p_job_id and post_id=p_post_id and kind='correct' and status='running') then raise exception 'Correction job missing' using errcode='22023'; end if;
 select payload into v_payload from public.jobs where id=p_job_id;
 select coalesce(max((payload->>'correction_sequence')::bigint),0) into v_sequence
   from public.jobs where post_id=p_post_id and kind='correct' and payload->>'correction_applied'='true';
 if v_payload ? 'correction_from_sequence' and (v_payload->>'correction_from_sequence')::bigint is distinct from v_sequence then
   raise exception 'Correction progress changed during the model call' using errcode='PT409';
 end if;
 select coalesce(array_agg(distinct value::uuid),array[]::uuid[]) into v_applied
   from public.jobs j cross join lateral jsonb_array_elements_text(coalesce(j.payload->'correction_pending_ids','[]'::jsonb))
   where j.post_id=p_post_id and j.kind='correct' and j.payload->>'correction_applied'='true';
 if v_payload ? 'correction_pending_ids' then
   select array_agg(value::uuid) into v_pending from jsonb_array_elements_text(v_payload->'correction_pending_ids');
 else
   -- Backward-compatible callers (including the question wrapper) retain the
   -- six-argument RPC. New workers always record their exact pending set.
   select array_agg(c.id order by c.created_at,c.id) into v_pending from public.post_comments c
     join public.post_comments last_comment on last_comment.id=p_through
     where c.post_id=p_post_id and c.author='user' and (c.created_at,c.id)<=(last_comment.created_at,last_comment.id)
       and not(c.id=any(v_applied));
 end if;
 if coalesce(cardinality(v_pending),0)=0 or not(p_through=any(v_pending)) or v_pending && v_applied then
   raise exception 'Correction message range is stale' using errcode='PT409';
 end if;
 if exists(select 1 from unnest(v_pending) as pending(id) where not exists(select 1 from public.post_comments c where c.id=pending.id and c.post_id=p_post_id and c.author='user')) then
   raise exception 'Correction message does not belong to post' using errcode='22023';
 end if;
 select array_agg(id order by id) into actual from public.current_post_items where post_id=p_post_id;
 select array_agg(id order by id) into expected from unnest(p_expected) id;
 if actual is distinct from expected then raise exception 'Items changed during correction' using errcode='PT409'; end if;
 if not exists(select 1 from public.post_comments where id=p_through and post_id=p_post_id and author='user') then raise exception 'Comment missing' using errcode='22023'; end if;
 if jsonb_typeof(p_items)<>'array' or length(btrim(p_reply))=0 then raise exception 'Invalid correction' using errcode='22023'; end if;
 update public.post_items set superseded_at=now() where post_id=p_post_id and superseded_at is null;
 for row in select value from jsonb_array_elements(p_items) loop
  prior := nullif(row->>'supersedes','')::uuid;
  if prior is not null and not (prior=any(coalesce(p_expected,array[]::uuid[]))) then raise exception 'Invalid prior item' using errcode='22023'; end if;
  insert into public.post_items(post_id,name,portion_text,portion_grams,box,mask_path,source,supersedes)
  values(p_post_id,row->>'name',row->>'portion_text',(row->>'portion_grams')::numeric,nullif(row->'box','null'::jsonb),row->>'mask_path','model',prior) returning id into new_id;
  perform public.store_item_nutrition(new_id,
      (row#>>'{nutrition,calories}')::numeric,
      (row#>>'{nutrition,protein_g}')::numeric,
      (row#>>'{nutrition,carbs_g}')::numeric,
      (row#>>'{nutrition,fat_g}')::numeric,
      (row#>>'{nutrition,fibre_g}')::numeric,
      (row#>>'{nutrition,sugar_g}')::numeric,
      (row#>>'{nutrition,sodium_mg}')::numeric,
      coalesce(row#>'{nutrition,micronutrients}','[]'::jsonb),
      row#>>'{nutrition,source_ref}',
      row#>>'{nutrition,food_category}',
      case when record_source.post_item_id is not null then record_source.record_description else row#>>'{nutrition,record_description}' end,
      case when record_source.post_item_id is not null then record_source.record_data_type else row#>>'{nutrition,record_data_type}' end,
      coalesce(nullif(row#>'{nutrition,resolution}','null'::jsonb),record_source.resolution), false) from (select 1) as one_row left join public.item_nutrition record_source
    on record_source.post_item_id=prior and record_source.source_ref=row#>>'{nutrition,source_ref}';
 end loop;
 insert into public.post_comments(post_id,author,body) values(p_post_id,'model',p_reply);
 update public.jobs set payload=payload||jsonb_build_object('correction_applied',true,'correction_sequence',v_sequence+1,
   'correction_through',p_through,'correction_pending_ids',to_jsonb(v_pending)) where id=p_job_id;
 -- A newly committed correction supersedes an earlier recompute failure.
 -- Idempotent replays return above, so an old completion cannot clear a newer failure.
 update public.posts set status='processing',fail_reason=null where id=p_post_id;
 if exists(select 1 from public.post_comments where post_id=p_post_id and author='user' and not(id=any(v_applied||v_pending))) then
  insert into public.jobs(post_id,kind,priority,status) select p_post_id,'correct',100,'queued'
   where not exists(select 1 from public.jobs where post_id=p_post_id and kind='correct' and status='queued');
  update public.posts set status='queued' where id=p_post_id;
 end if;
 return true;
end;
$function$;

create or replace function public.persist_photo_correction(p_post_id uuid, p_job_id uuid, p_expected uuid[], p_items jsonb, p_message jsonb, p_question jsonb DEFAULT NULL::jsonb)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare job public.jobs; actual uuid[]; expected uuid[]; row jsonb; prior uuid; fresh uuid; applied uuid[]; pending uuid[]; seq bigint;
begin
 perform 1 from public.posts where id=p_post_id for update;
 if not found or not public.post_work_matches(p_post_id,p_job_id) then raise exception 'Photo job no longer owns meal' using errcode='PT409';end if;
 select * into job from public.jobs where id=p_job_id and post_id=p_post_id and kind='correct' and status='running' for update;
 if not found or not coalesce((job.payload->>'photo_added')::boolean,false) then raise exception 'Photo correction missing' using errcode='22023';end if;
 if coalesce((job.payload->>'correction_applied')::boolean,false) then return false;end if;
 select coalesce(max((payload->>'correction_sequence')::bigint),0) into seq from public.jobs where post_id=p_post_id and kind='correct' and payload->>'correction_applied'='true';
 if (job.payload->>'correction_from_sequence')::bigint is distinct from seq then raise exception 'Correction progress changed' using errcode='PT409';end if;
 select coalesce(array_agg(distinct value::uuid),array[]::uuid[]) into applied from public.jobs j cross join lateral jsonb_array_elements_text(coalesce(j.payload->'correction_pending_ids','[]')) where j.post_id=p_post_id and j.kind='correct' and j.payload->>'correction_applied'='true';
 select coalesce(array_agg(value::uuid),array[]::uuid[]) into pending from jsonb_array_elements_text(coalesce(job.payload->'correction_pending_ids','[]'));
 if pending && applied or exists(select 1 from unnest(pending) pending_id where not exists(select 1 from public.post_comments where id=pending_id and post_id=p_post_id and author='user')) then raise exception 'Correction messages changed' using errcode='PT409';end if;
 select array_agg(id order by id) into actual from public.current_post_items where post_id=p_post_id;
 select array_agg(id order by id) into expected from unnest(p_expected) id;
 if actual is distinct from expected then raise exception 'Items changed during photo correction' using errcode='PT409';end if;
 if jsonb_typeof(p_items) is distinct from 'array' or p_message is null or octet_length(p_message::text)>100000 then raise exception 'Invalid correction' using errcode='22023';end if;
 update public.post_items set superseded_at=now() where post_id=p_post_id and superseded_at is null;
 for row in select value from jsonb_array_elements(p_items) loop
  prior:=nullif(row->>'supersedes','')::uuid;
  if prior is not null and not(prior=any(coalesce(p_expected,array[]::uuid[]))) then raise exception 'Invalid source item' using errcode='22023';end if;
  insert into public.post_items(post_id,name,portion_text,portion_grams,box,mask_path,source,supersedes) values(p_post_id,row->>'name',row->>'portion_text',(row->>'portion_grams')::numeric,nullif(row->'box','null'::jsonb),row->>'mask_path','model',prior) returning id into fresh;
  perform public.store_item_nutrition(fresh,
      (row#>>'{nutrition,calories}')::numeric,
      (row#>>'{nutrition,protein_g}')::numeric,
      (row#>>'{nutrition,carbs_g}')::numeric,
      (row#>>'{nutrition,fat_g}')::numeric,
      (row#>>'{nutrition,fibre_g}')::numeric,
      (row#>>'{nutrition,sugar_g}')::numeric,
      (row#>>'{nutrition,sodium_mg}')::numeric,
      coalesce(row#>'{nutrition,micronutrients}','[]'),
      row#>>'{nutrition,source_ref}',
      row#>>'{nutrition,food_category}',
      case when record_source.post_item_id is not null then record_source.record_description else row#>>'{nutrition,record_description}' end,
      case when record_source.post_item_id is not null then record_source.record_data_type else row#>>'{nutrition,record_data_type}' end,
      coalesce(nullif(row#>'{nutrition,resolution}','null'::jsonb),record_source.resolution), false) from (select 1) as one_row left join public.item_nutrition record_source
    on record_source.post_item_id=prior and record_source.source_ref=row#>>'{nutrition,source_ref}';
 end loop;
 perform public.append_meal_summary(p_post_id,p_message);
 if p_question is not null then
  insert into public.post_comments(post_id,author,body,created_at) values(p_post_id,'model',p_question->>'question',clock_timestamp());
 end if;
 update public.jobs set payload=payload||jsonb_build_object('correction_applied',true,'correction_sequence',seq+1,'correction_pending_ids',to_jsonb(pending)) where id=p_job_id;
 update public.posts set status=case when p_question is null then 'processing' else 'needs_input' end,needs_input=p_question,fail_reason=null where id=p_post_id;
 if exists(select 1 from public.post_comments where post_id=p_post_id and author='user' and not(id=any(applied||pending))) then
  insert into public.jobs(post_id,kind,priority,status) select p_post_id,'correct',100,'queued' where not exists(select 1 from public.jobs where post_id=p_post_id and kind='correct' and status='queued');
  update public.posts set status='queued',needs_input=null where id=p_post_id;
 end if;
 return true;
end $function$;

create or replace function public.persist_photo_correction(p_post_id uuid, p_job_id uuid, p_expected uuid[], p_items jsonb, p_reply text, p_question jsonb DEFAULT NULL::jsonb)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare job public.jobs; actual uuid[]; expected uuid[]; row jsonb; prior uuid; fresh uuid; applied uuid[]; pending uuid[]; seq bigint;
begin
 perform 1 from public.posts where id=p_post_id for update;
 if not found or not public.post_work_matches(p_post_id,p_job_id) then raise exception 'Photo job no longer owns meal' using errcode='PT409';end if;
 select * into job from public.jobs where id=p_job_id and post_id=p_post_id and kind='correct' and status='running' for update;
 if not found or not coalesce((job.payload->>'photo_added')::boolean,false) then raise exception 'Photo correction missing' using errcode='22023';end if;
 if coalesce((job.payload->>'correction_applied')::boolean,false) then return false;end if;
 select coalesce(max((payload->>'correction_sequence')::bigint),0) into seq from public.jobs where post_id=p_post_id and kind='correct' and payload->>'correction_applied'='true';
 if (job.payload->>'correction_from_sequence')::bigint is distinct from seq then raise exception 'Correction progress changed' using errcode='PT409';end if;
 select coalesce(array_agg(distinct value::uuid),array[]::uuid[]) into applied from public.jobs j cross join lateral jsonb_array_elements_text(coalesce(j.payload->'correction_pending_ids','[]')) where j.post_id=p_post_id and j.kind='correct' and j.payload->>'correction_applied'='true';
 select coalesce(array_agg(value::uuid),array[]::uuid[]) into pending from jsonb_array_elements_text(coalesce(job.payload->'correction_pending_ids','[]'));
 if pending && applied or exists(select 1 from unnest(pending) pending_id where not exists(select 1 from public.post_comments where id=pending_id and post_id=p_post_id and author='user')) then raise exception 'Correction messages changed' using errcode='PT409';end if;
 select array_agg(id order by id) into actual from public.current_post_items where post_id=p_post_id;
 select array_agg(id order by id) into expected from unnest(p_expected) id;
 if actual is distinct from expected then raise exception 'Items changed during photo correction' using errcode='PT409';end if;
 if jsonb_typeof(p_items)<>'array' or char_length(btrim(p_reply))=0 then raise exception 'Invalid correction' using errcode='22023';end if;
 update public.post_items set superseded_at=now() where post_id=p_post_id and superseded_at is null;
 for row in select value from jsonb_array_elements(p_items) loop
  prior:=nullif(row->>'supersedes','')::uuid;
  if prior is not null and not(prior=any(coalesce(p_expected,array[]::uuid[]))) then raise exception 'Invalid source item' using errcode='22023';end if;
  insert into public.post_items(post_id,name,portion_text,portion_grams,box,mask_path,source,supersedes) values(p_post_id,row->>'name',row->>'portion_text',(row->>'portion_grams')::numeric,nullif(row->'box','null'::jsonb),row->>'mask_path','model',prior) returning id into fresh;
  perform public.store_item_nutrition(fresh,
      (row#>>'{nutrition,calories}')::numeric,
      (row#>>'{nutrition,protein_g}')::numeric,
      (row#>>'{nutrition,carbs_g}')::numeric,
      (row#>>'{nutrition,fat_g}')::numeric,
      (row#>>'{nutrition,fibre_g}')::numeric,
      (row#>>'{nutrition,sugar_g}')::numeric,
      (row#>>'{nutrition,sodium_mg}')::numeric,
      coalesce(row#>'{nutrition,micronutrients}','[]'),
      row#>>'{nutrition,source_ref}',
      row#>>'{nutrition,food_category}',
      case when record_source.post_item_id is not null then record_source.record_description else row#>>'{nutrition,record_description}' end,
      case when record_source.post_item_id is not null then record_source.record_data_type else row#>>'{nutrition,record_data_type}' end,
      coalesce(nullif(row#>'{nutrition,resolution}','null'::jsonb),record_source.resolution), false) from (select 1) as one_row left join public.item_nutrition record_source
    on record_source.post_item_id=prior and record_source.source_ref=row#>>'{nutrition,source_ref}';
 end loop;
 insert into public.post_comments(post_id,author,body) values(p_post_id,'model',coalesce(p_question->>'question',p_reply));
 update public.jobs set payload=payload||jsonb_build_object('correction_applied',true,'correction_sequence',seq+1,'correction_pending_ids',to_jsonb(pending)) where id=p_job_id;
 update public.posts set status=case when p_question is null then 'processing' else 'needs_input' end,needs_input=p_question,fail_reason=null where id=p_post_id;
 if exists(select 1 from public.post_comments where post_id=p_post_id and author='user' and not(id=any(applied||pending))) then
  insert into public.jobs(post_id,kind,priority,status) select p_post_id,'correct',100,'queued' where not exists(select 1 from public.jobs where post_id=p_post_id and kind='correct' and status='queued');
  update public.posts set status='queued',needs_input=null where id=p_post_id;
 end if;
 return true;
end $function$;

create or replace function public.persist_removed_rebuild(p_post_id uuid, p_job_id uuid, p_expected uuid[], p_comments uuid[], p_photos uuid[], p_items jsonb, p_message jsonb)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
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
 select coalesce(array_agg(id order by position,id),'{}') into actual from public.post_media where post_id=p_post_id and kind='photo' and not_eaten;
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
  perform public.store_item_nutrition(new_id,
      (n->>'calories')::numeric,
      (n->>'protein_g')::numeric,
      (n->>'carbs_g')::numeric,
      (n->>'fat_g')::numeric,
      (n->>'fibre_g')::numeric,
      (n->>'sugar_g')::numeric,
      (n->>'sodium_mg')::numeric,
      coalesce(n->'micronutrients','[]'::jsonb),
      n->>'source_ref',
      n->>'food_category',
      case when record_source.post_item_id is not null then record_source.record_description else n->>'record_description' end,
      case when record_source.post_item_id is not null then record_source.record_data_type else n->>'record_data_type' end,
      coalesce(nullif(n->'resolution','null'::jsonb),record_source.resolution), false) from (select 1) as one_row left join public.item_nutrition record_source
    on record_source.post_item_id=prior and record_source.source_ref=n->>'source_ref';
 end loop;
 perform public.append_meal_summary(p_post_id,p_message);
 update public.jobs set payload=payload||jsonb_build_object('removal_rebuilt',true) where id=p_job_id;
 -- Include these messages in future correction windows without re-applying them.
 insert into public.jobs(post_id,kind,status,priority,payload,finished_at)
 values(p_post_id,'correct','finished',100,jsonb_build_object('correction_applied',true,'correction_pending_ids',to_jsonb(p_comments),'correction_sequence',coalesce((select max((payload->>'correction_sequence')::bigint) from public.jobs where post_id=p_post_id and kind='correct' and payload->>'correction_applied'='true'),0)+1),now());
 perform set_config('mfa.reset_leftovers','off',true);
 return true;
end $function$;

create or replace function public.persist_removed_rebuild(p_post_id uuid, p_job_id uuid, p_expected uuid[], p_comments uuid[], p_photos uuid[], p_items jsonb, p_reply text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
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
 select coalesce(array_agg(id order by position,id),'{}') into actual from public.post_media where post_id=p_post_id and kind='photo' and not_eaten;
 if actual is distinct from p_photos then raise exception 'Photos changed during rebuild' using errcode='PT409';end if;
 if jsonb_typeof(p_items) is distinct from 'array' or length(p_reply)>4000 or length(btrim(p_reply))=0 then raise exception 'Invalid rebuilt revision' using errcode='22023';end if;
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
  perform public.store_item_nutrition(new_id,
      (n->>'calories')::numeric,
      (n->>'protein_g')::numeric,
      (n->>'carbs_g')::numeric,
      (n->>'fat_g')::numeric,
      (n->>'fibre_g')::numeric,
      (n->>'sugar_g')::numeric,
      (n->>'sodium_mg')::numeric,
      coalesce(n->'micronutrients','[]'::jsonb),
      n->>'source_ref',
      n->>'food_category',
      case when record_source.post_item_id is not null then record_source.record_description else n->>'record_description' end,
      case when record_source.post_item_id is not null then record_source.record_data_type else n->>'record_data_type' end,
      coalesce(nullif(n->'resolution','null'::jsonb),record_source.resolution), false) from (select 1) as one_row left join public.item_nutrition record_source
    on record_source.post_item_id=prior and record_source.source_ref=n->>'source_ref';
 end loop;
 insert into public.post_comments(post_id,author,body) values(p_post_id,'model',p_reply);
 update public.jobs set payload=payload||jsonb_build_object('removal_rebuilt',true) where id=p_job_id;
 -- Include these messages in future correction windows without re-applying them.
 insert into public.jobs(post_id,kind,status,priority,payload,finished_at)
 values(p_post_id,'correct','finished',100,jsonb_build_object('correction_applied',true,'correction_pending_ids',to_jsonb(p_comments),'correction_sequence',coalesce((select max((payload->>'correction_sequence')::bigint) from public.jobs where post_id=p_post_id and kind='correct' and payload->>'correction_applied'='true'),0)+1),now());
 perform set_config('mfa.reset_leftovers','off',true);
 return true;
end $function$;

create or replace function public.write_item_nutrition(p_item_id uuid,p_nutrition jsonb)
returns void language sql set search_path=public,pg_temp as $nutrition$
    select public.store_item_nutrition(p_item_id,
      (p_nutrition ->> 'calories')::numeric,
      (p_nutrition ->> 'protein_g')::numeric,
      (p_nutrition ->> 'carbs_g')::numeric,
      (p_nutrition ->> 'fat_g')::numeric,
      (p_nutrition ->> 'fibre_g')::numeric,
      (p_nutrition ->> 'sugar_g')::numeric,
      (p_nutrition ->> 'sodium_mg')::numeric,
      coalesce(nullif(p_nutrition -> 'micronutrients', 'null'::jsonb), '[]'::jsonb),
      p_nutrition ->> 'source_ref',
      p_nutrition ->> 'food_category',
      p_nutrition->>'record_description',
      p_nutrition->>'record_data_type',
      nullif(p_nutrition->'resolution','null'::jsonb), true);
$nutrition$;
do $acl$ begin if exists(select 1 from pg_proc p cross join lateral aclexplode(coalesce(p.proacl,acldefault('f',p.proowner)))a where p.oid='public.store_item_nutrition(uuid,numeric,numeric,numeric,numeric,numeric,numeric,numeric,jsonb,text,text,text,text,jsonb,boolean)'::regprocedure and a.grantee<>p.proowner)then raise exception 'Internal helper still grants another role';end if;end $acl$;
-- A current owner-scoped record projection, never saved snapshot record JSON.
create function public.saved_copy_record_sources(p_post uuid,p_owner uuid) returns jsonb
language sql stable security definer set search_path=public,pg_temp as $records$
 select coalesce(jsonb_agg(jsonb_build_object('id',i.id,'name',i.name,'source_ref',n.source_ref,'record_description',n.record_description,'record_data_type',n.record_data_type,'food_category',n.food_category,'resolution',n.resolution) order by i.id),'[]'::jsonb)
 from public.posts p join public.current_post_items i on i.post_id=p.id join public.item_nutrition n on n.post_item_id=i.id
 where p.id=p_post and p.user_id=p_owner;
$records$;
revoke all on function public.saved_copy_record_sources(uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.saved_copy_record_sources(uuid,uuid) to service_role;

create function public.prepare_saved_copy_operation(p_operation_id uuid,p_source_id uuid,p_eaten_at timestamptz,p_render_zone text)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $prepare$
declare owner_id uuid:=auth.uid();receipt public.copy_post_operations;s public.saved_meals;
begin
 if owner_id is null then raise exception 'Authentication required' using errcode='42501';end if;

 perform public.require_capture_zone(p_render_zone);
 if owner_id is null or p_operation_id is null or p_source_id is null or p_eaten_at is null or p_eaten_at>now()+interval '5 minutes' then raise exception 'Invalid copy operation' using errcode='22023';end if;
 perform pg_advisory_xact_lock(hashtextextended('copy-operation:'||p_operation_id::text,0));
 select * into receipt from public.copy_post_operations where operation_id=p_operation_id for update;
 if found then
  if receipt.user_id<>owner_id then raise exception 'Copy operation not found' using errcode='42501';end if;
  if receipt.source_id<>p_source_id or not receipt.saved or receipt.eaten_at<>p_eaten_at then raise exception 'Copy selection changed' using errcode='PT409';end if;
  if receipt.cancelled then raise exception 'Copy cancelled' using errcode='PT410';end if;
  perform 1 from public.posts where id=receipt.post_id and user_id=owner_id and deleted_at is null for update;
  if not found then raise exception 'Copied post removed' using errcode='PT410';end if;
  update public.posts set render_time_zone=p_render_zone where id=receipt.post_id and render_time_zone is null;
  if (select render_time_zone from public.posts where id=receipt.post_id) is distinct from p_render_zone then raise exception 'Capture zone changed' using errcode='PT409';end if;
  return jsonb_build_object('owner_id',owner_id,'operation_id',p_operation_id,'source_id',p_source_id,'eaten_at',p_eaten_at,'render_zone',p_render_zone)||jsonb_build_object('post_id',receipt.post_id);
 end if;

 select * into s from public.saved_meals where id=p_source_id and user_id=owner_id;
 if not found then raise exception 'Saved meal not found' using errcode='42501';end if;
 return jsonb_build_object('owner_id',owner_id,'operation_id',p_operation_id,'source_id',p_source_id,'eaten_at',p_eaten_at,'render_zone',p_render_zone)||jsonb_build_object('record_sources',public.saved_copy_record_sources(s.source_post_id,owner_id),'snapshot',jsonb_build_object('id',s.id,'name',s.name,'source_post_id',s.source_post_id,'items',s.items,'drinks',s.drinks),'version',md5((jsonb_build_object('id',s.id,'name',s.name,'source_post_id',s.source_post_id,'items',s.items,'drinks',s.drinks)||jsonb_build_object('record_sources',public.saved_copy_record_sources(s.source_post_id,owner_id)))::text));
end $prepare$;
revoke all on function public.prepare_saved_copy_operation(uuid,uuid,timestamptz,text) from public,anon,authenticated,service_role;
grant execute on function public.prepare_saved_copy_operation(uuid,uuid,timestamptz,text) to authenticated;

create function public.publish_resolved_saved_copy_operation(p_operation_id uuid,p_source_id uuid,p_eaten_at timestamptz,p_render_zone text,p_user_id uuid,p_snapshot jsonb,p_record_sources jsonb,p_items jsonb,p_intake jsonb,p_version text)
returns uuid language plpgsql security definer set search_path=public,pg_temp as $publish$
declare receipt public.copy_post_operations;s public.saved_meals;original_id uuid;result uuid;item_id uuid;row jsonb;n jsonb;logged_before timestamptz;logged_after timestamptz;item_ids uuid[]:=array[]::uuid[];index_value integer;item_index integer:=0;
begin
 if auth.role() is distinct from 'service_role' then raise exception 'Service publication required' using errcode='42501';end if;

 perform public.require_capture_zone(p_render_zone);
 if p_user_id is null or p_operation_id is null or p_source_id is null or p_eaten_at is null or p_eaten_at>now()+interval '5 minutes' then raise exception 'Invalid copy operation' using errcode='22023';end if;
 perform pg_advisory_xact_lock(hashtextextended('copy-operation:'||p_operation_id::text,0));
 select * into receipt from public.copy_post_operations where operation_id=p_operation_id for update;
 if found then
  if receipt.user_id<>p_user_id then raise exception 'Copy operation not found' using errcode='42501';end if;
  if receipt.source_id<>p_source_id or not receipt.saved or receipt.eaten_at<>p_eaten_at then raise exception 'Copy selection changed' using errcode='PT409';end if;
  if receipt.cancelled then raise exception 'Copy cancelled' using errcode='PT410';end if;
  perform 1 from public.posts where id=receipt.post_id and user_id=p_user_id and deleted_at is null for update;
  if not found then raise exception 'Copied post removed' using errcode='PT410';end if;
  update public.posts set render_time_zone=p_render_zone where id=receipt.post_id and render_time_zone is null;
  if (select render_time_zone from public.posts where id=receipt.post_id) is distinct from p_render_zone then raise exception 'Capture zone changed' using errcode='PT409';end if;
  return receipt.post_id;
 end if;

 -- Same original-before-saved lock order as both existing copy entrypoints.
 select source_post_id into original_id from public.saved_meals where id=p_source_id and user_id=p_user_id;
 if not found then raise exception 'Saved meal not found' using errcode='42501';end if;
 if original_id is not null then
  perform id from public.posts where id=original_id and user_id=p_user_id for update;
  perform i.id from public.post_items i join public.posts p on p.id=i.post_id where p.id=original_id and p.user_id=p_user_id order by i.id for update of i;
  perform n.post_item_id from public.item_nutrition n join public.post_items i on i.id=n.post_item_id join public.posts p on p.id=i.post_id where p.id=original_id and p.user_id=p_user_id order by n.post_item_id for update of n;
 end if;
 select * into s from public.saved_meals where id=p_source_id and user_id=p_user_id for update;
 if not found then raise exception 'Saved meal not found' using errcode='42501';end if;
 if p_version is distinct from md5((jsonb_build_object('id',s.id,'name',s.name,'source_post_id',s.source_post_id,'items',s.items,'drinks',s.drinks)||jsonb_build_object('record_sources',public.saved_copy_record_sources(s.source_post_id,p_user_id)))::text)then raise exception 'Saved snapshot or source records changed during resolution' using errcode='PT409';end if;
 if p_items is null or jsonb_typeof(p_items)<>'array' or jsonb_array_length(p_items)=0 or jsonb_array_length(p_items)<>jsonb_array_length(s.items) or p_intake is null or jsonb_typeof(p_intake)<>'array' then raise exception 'Invalid trusted facts' using errcode='22023';end if;
 logged_before:=s.last_logged_at;
 insert into public.posts(user_id,caption,eaten_at,status,analysis_initialized_at,source_post_id,render_time_zone)
 values(p_user_id,s.name,p_eaten_at,'ready',clock_timestamp(),s.source_post_id,p_render_zone) returning id into result;
 for row in select value from jsonb_array_elements(p_items)loop
  -- Ordinary saved rows stay in SQL: no JSON/JS numeric rounding or metadata narrowing.
  if row->'resolved_drink' is distinct from 'true'::jsonb then row:=s.items->item_index;end if;
  item_index:=item_index+1;
  insert into public.post_items(post_id,name,portion_grams,portion_text,source)
  values(result,row->>'name',(row->>'portion_grams')::numeric,row->>'portion_text','user')returning id into item_id;
  item_ids:=array_append(item_ids,item_id);
  n:=row->'nutrition';
  perform public.store_item_nutrition(item_id,(n->>'calories')::numeric,(n->>'protein_g')::numeric,(n->>'carbs_g')::numeric,(n->>'fat_g')::numeric,(n->>'fibre_g')::numeric,(n->>'sugar_g')::numeric,(n->>'sodium_mg')::numeric,coalesce(n->'micronutrients','[]'::jsonb),n->>'source_ref',n->>'food_category',n->>'record_description',n->>'record_data_type',nullif(n->'resolution','null'::jsonb)||jsonb_build_object('source','copied'),false);
 end loop;
 for row in select value from jsonb_array_elements(p_intake)loop
  if row->>'kind' not in('water','caffeine','alcohol') or row->>'kind' is null or (row->>'ml')::integer is null or (row->>'ml')::integer not between 1 and 5000 or row->>'label' is null then raise exception 'Invalid resolved intake' using errcode='22023';end if;
  if row->>'source'='item' then
   index_value:=(row->>'item_index')::integer;
   if index_value is null or index_value<0 or index_value>=array_length(item_ids,1) then raise exception 'Resolved intake item missing' using errcode='22023';end if;
   item_id:=item_ids[index_value+1];
  elsif row->>'source'='sheet' then
   if row->>'kind'='alcohol' or row->>'amount' is null or row->>'item_index' is not null then raise exception 'Invalid sheet intake' using errcode='22023';end if;
   item_id:=null;
  else raise exception 'Invalid intake source' using errcode='22023';end if;
  insert into public.intake_logs(user_id,kind,amount,ml,label,post_id,post_item_id,logged_at,source)
  values(p_user_id,row->>'kind',(row->>'amount')::integer,(row->>'ml')::integer,row->>'label',result,item_id,p_eaten_at,row->>'source');
 end loop;
 -- 0097 constraints preserve unknown item caffeine/alcohol; sheet unknowns never synthesize intake.
 logged_after:=clock_timestamp();
 update public.saved_meals set last_logged_at=logged_after where id=s.id and user_id=p_user_id;
 insert into public.copy_post_operations(operation_id,user_id,source_id,saved,eaten_at,post_id,last_logged)
 values(p_operation_id,p_user_id,p_source_id,true,p_eaten_at,result,jsonb_build_array(jsonb_build_object('id',s.id,'before',logged_before,'after',logged_after)));
 return result;
end $publish$;
revoke all on function public.publish_resolved_saved_copy_operation(uuid,uuid,timestamptz,text,uuid,jsonb,jsonb,jsonb,jsonb,text) from public,anon,authenticated,service_role;
grant execute on function public.publish_resolved_saved_copy_operation(uuid,uuid,timestamptz,text,uuid,jsonb,jsonb,jsonb,jsonb,text) to service_role;
notify pgrst,'reload schema';

create or replace function public.publish_copy_operation(p_operation_id uuid,p_source_id uuid,p_saved boolean,p_eaten_at timestamptz)
returns uuid language plpgsql security definer set search_path=public,pg_temp as $$
declare receipt public.copy_post_operations; owner_id uuid:=auth.uid(); result uuid; original_id uuid; logged_before jsonb; logged_changes jsonb;
begin
 if owner_id is null then raise exception 'Authentication required' using errcode='42501';end if;
 if p_operation_id is null or p_source_id is null or p_saved is null or p_eaten_at is null or p_eaten_at>now()+interval '5 minutes' then raise exception 'Invalid copy operation' using errcode='22023';end if;
 perform pg_advisory_xact_lock(hashtextextended('copy-operation:'||p_operation_id::text,0));
 select * into receipt from public.copy_post_operations where operation_id=p_operation_id for update;
 if found then
  if receipt.user_id<>owner_id then raise exception 'Copy operation not found' using errcode='42501';end if;
  if receipt.source_id<>p_source_id or receipt.saved<>p_saved or receipt.eaten_at<>p_eaten_at then raise exception 'Copy selection changed' using errcode='PT409';end if;
  if receipt.cancelled then raise exception 'This pending copy was removed' using errcode='PT410';end if;
  if receipt.post_id is null or not exists(select 1 from public.posts where id=receipt.post_id and user_id=owner_id and deleted_at is null) then raise exception 'This copied post was removed' using errcode='PT410';end if;
  return receipt.post_id;
 end if;
 if p_saved then raise exception 'Saved copy requires trusted resolution' using errcode='PT503';end if;
 -- Use the original-post-before-saved-row lock order for both entry points.
 -- A saved snapshot remains usable when its original post has disappeared.
 perform id from public.posts where id=p_source_id and user_id=owner_id and status='ready' and deleted_at is null for update;
 if not found then raise exception 'Meal not found' using errcode='42501';end if;
 perform id from public.saved_meals where user_id=owner_id and ((p_saved and id=p_source_id) or (not p_saved and source_post_id=p_source_id)) order by id for update;
 select coalesce(jsonb_agg(jsonb_build_object('id',id,'before',last_logged_at)),'[]'::jsonb) into logged_before
 from public.saved_meals where user_id=owner_id and ((p_saved and id=p_source_id) or (not p_saved and source_post_id=p_source_id));
 result:=public.copy_owned_post(p_source_id,p_eaten_at);
 select coalesce(jsonb_agg(entry.value||jsonb_build_object('after',saved.last_logged_at)),'[]'::jsonb) into logged_changes
 from jsonb_array_elements(logged_before) entry join public.saved_meals saved on saved.id=(entry.value->>'id')::uuid and saved.user_id=owner_id;
 insert into public.copy_post_operations(operation_id,user_id,source_id,saved,eaten_at,post_id,last_logged)
 values(p_operation_id,owner_id,p_source_id,p_saved,p_eaten_at,result,logged_changes);
 return result;
end $$;
create or replace function public.publish_copy_operation(p_operation_id uuid,p_source_id uuid,p_saved boolean,p_eaten_at timestamptz,p_render_zone text)
returns uuid language plpgsql security definer set search_path=public,pg_temp as $$
declare receipt public.copy_post_operations; owner_id uuid:=auth.uid(); result uuid; original_id uuid; logged_before jsonb; logged_changes jsonb;
begin
 perform public.require_capture_zone(p_render_zone);
 if owner_id is null then raise exception 'Authentication required' using errcode='42501';end if;
 if p_operation_id is null or p_source_id is null or p_saved is null or p_eaten_at is null or p_eaten_at>now()+interval '5 minutes' then raise exception 'Invalid copy operation' using errcode='22023';end if;
 perform pg_advisory_xact_lock(hashtextextended('copy-operation:'||p_operation_id::text,0));
 select * into receipt from public.copy_post_operations where operation_id=p_operation_id for update;
 if found then
  if receipt.user_id<>owner_id then raise exception 'Copy operation not found' using errcode='42501';end if;
  if receipt.source_id<>p_source_id or receipt.saved<>p_saved or receipt.eaten_at<>p_eaten_at then raise exception 'Copy selection changed' using errcode='PT409';end if;
  if receipt.cancelled then raise exception 'This pending copy was removed' using errcode='PT410';end if;
  if receipt.post_id is null or not exists(select 1 from public.posts where id=receipt.post_id and user_id=owner_id and deleted_at is null) then raise exception 'This copied post was removed' using errcode='PT410';end if;
  perform 1 from public.posts where id=receipt.post_id for update;
  -- C1 may have committed its receipt before its separate zone save failed.
  -- Repair a missing zone with this explicit retry value; never overwrite one.
  update public.posts set render_time_zone=p_render_zone where id=receipt.post_id and render_time_zone is null;
  if (select render_time_zone from public.posts where id=receipt.post_id) is distinct from p_render_zone then
   raise exception 'The capture time zone changed' using errcode='PT409';
  end if;
  return receipt.post_id;
 end if;
 if p_saved then raise exception 'Saved copy requires trusted resolution' using errcode='PT503';end if;
 -- Use the original-post-before-saved-row lock order for both entry points.
 -- A saved snapshot remains usable when its original post has disappeared.
 perform id from public.posts where id=p_source_id and user_id=owner_id and status='ready' and deleted_at is null for update;
 if not found then raise exception 'Meal not found' using errcode='42501';end if;
 perform id from public.saved_meals where user_id=owner_id and ((p_saved and id=p_source_id) or (not p_saved and source_post_id=p_source_id)) order by id for update;
 select coalesce(jsonb_agg(jsonb_build_object('id',id,'before',last_logged_at)),'[]'::jsonb) into logged_before
 from public.saved_meals where user_id=owner_id and ((p_saved and id=p_source_id) or (not p_saved and source_post_id=p_source_id));
 result:=public.copy_owned_post(p_source_id,p_eaten_at);
 update public.posts set render_time_zone=p_render_zone where id=result;
 select coalesce(jsonb_agg(entry.value||jsonb_build_object('after',saved.last_logged_at)),'[]'::jsonb) into logged_changes
 from jsonb_array_elements(logged_before) entry join public.saved_meals saved on saved.id=(entry.value->>'id')::uuid and saved.user_id=owner_id;
 insert into public.copy_post_operations(operation_id,user_id,source_id,saved,eaten_at,post_id,last_logged)
 values(p_operation_id,owner_id,p_source_id,p_saved,p_eaten_at,result,logged_changes);
 return result;
end $$;
drop function public.log_saved_meal(uuid,timestamptz);
drop function public.copy_owned_saved_meal(uuid,timestamptz);
drop function public.repair_saved_copy(uuid,uuid,jsonb,jsonb,jsonb);
drop function public.saved_copy_repair_snapshot(uuid,uuid);
notify pgrst,'reload schema';
commit;
