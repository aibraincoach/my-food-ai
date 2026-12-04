-- #1482. Depends on applied 0084 and 0087 (therefore 0082); no backfill.
-- Writer bodies are pinned after those migrations. Apply only under a separate PM order.
begin;
set local lock_timeout='1s';
set local statement_timeout='5s';
do $guard$ declare expected record; actual text;
begin
 if to_regprocedure('public.require_meal_summary(jsonb)') is null
 or not exists(select 1 from information_schema.columns where table_schema='public' and table_name='item_nutrition' and column_name='record_description') then
  raise exception '0090 requires applied 0084 and 0087' using errcode='22023';
 end if;
 for expected in select * from (values

 ('public.edit_post_item_with_nutrition(uuid,uuid,text,uuid,text,numeric,jsonb,jsonb)','f712e78a9270e50bf79779bd735067c9'),
 ('public.persist_correction(uuid,uuid,uuid[],uuid,jsonb,text)','0bad8d52c1288f4145094976aead2a55'),
 ('public.create_food_post(uuid,timestamp with time zone,text,numeric,jsonb,jsonb)','bfee07577eddbb57dab43c33f3a533c8'),
 ('public.copy_owned_post(uuid,timestamp with time zone)','a4249ab6a8960b44a753dca1e53f3307'),
 ('public.apply_post_remainder(uuid,uuid,uuid,uuid[],jsonb,text)','85dcc815f4a1e10685e1ceccded0cec1'),
 ('public.persist_photo_correction(uuid,uuid,uuid[],jsonb,text,jsonb)','919522d6a8746a0300ecae5cf3051dd8'),
 ('public.apply_post_remainder(uuid,uuid,uuid,uuid[],jsonb,jsonb)','ca16cadbd19af3696f68b28e8f325319'),
 ('public.persist_correction(uuid,uuid,uuid[],uuid,jsonb,jsonb)','25249c3bb6cff367e2a1a09adf0fd48e'),
 ('public.persist_photo_correction(uuid,uuid,uuid[],jsonb,jsonb,jsonb)','9e206f8b576bfba3f9103f26a0c11ebf'),
 ('public.persist_removed_rebuild(uuid,uuid,uuid[],uuid[],uuid[],jsonb,jsonb)','4eb2abb5cf0b35050b35f0c4de371ce8'),
 ('public.persist_removed_rebuild(uuid,uuid,uuid[],uuid[],uuid[],jsonb,text)','1ada8b3f189ab969d267791bd0bdd51f'),
 ('public.persist_analysis_initial(uuid,jsonb,text)','17c4798079d0e3f8c26daa08ec678775'),
 ('public.persist_analysis_initial(uuid,jsonb,jsonb)','3fcb7eb2dde5d38cab0ff135054e85a5'),
 ('public.copy_owned_saved_meal(uuid,timestamp with time zone)','2af1ff326424e3389c3aa56eacdbcd14'),
 ('public.correct_barcode_item(uuid,uuid,text,text,numeric,text,jsonb,jsonb)','fe796349d315eda87eac7060bbead637'),
 ('public.correct_barcode_item(uuid,uuid,text,text,numeric,text,jsonb)','06b7a8028df479420d5b0725c1581307')

 ) as pins(signature,body_md5) loop
  select md5(prosrc) into actual from pg_proc where oid=to_regprocedure(expected.signature);
  if actual is distinct from expected.body_md5 then raise exception '0090 writer changed: %',expected.signature using errcode='22023';end if;
 end loop;
end $guard$;
alter table public.item_nutrition add column resolution jsonb;
alter table public.item_nutrition add constraint item_nutrition_resolution_check check (
 resolution is null or coalesce((jsonb_typeof(resolution)='object' and resolution ?& array['source','name','matcherVersion','reference']
 and jsonb_typeof(resolution->'source')='string' and jsonb_typeof(resolution->'name')='string'
 and jsonb_typeof(resolution->'matcherVersion')='string' and jsonb_typeof(resolution->'reference')='string'
 and resolution->>'source' in ('selected','copied') and length(trim(resolution->>'name')) between 1 and 500
 and length(resolution->>'matcherVersion') between 1 and 128
 and resolution->>'reference' ~ '^([1-9][0-9]*|mext:[0-9]{5})$' and length(resolution::text)<=2048),false)
);
alter table public.posts add column open_identify_failed boolean not null default false;


-- edit_post_item_with_nutrition(uuid,uuid,text,uuid,text,numeric,jsonb,jsonb)
CREATE OR REPLACE FUNCTION public.edit_post_item_with_nutrition(p_post_id uuid, p_user_id uuid, p_action text, p_item_id uuid, p_name text, p_portion_grams numeric, p_box jsonb, p_nutrition jsonb)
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
  insert into public.item_nutrition(post_item_id, calories, protein_g, carbs_g, fat_g,
    fibre_g, sugar_g, sodium_mg, micronutrients, source_ref,food_category,record_description,record_data_type,resolution)
  values (v_new, (p_nutrition->>'calories')::numeric, (p_nutrition->>'protein_g')::numeric,
    (p_nutrition->>'carbs_g')::numeric, (p_nutrition->>'fat_g')::numeric,
    (p_nutrition->>'fibre_g')::numeric, (p_nutrition->>'sugar_g')::numeric,
    (p_nutrition->>'sodium_mg')::numeric, coalesce(p_nutrition->'micronutrients','[]'::jsonb), p_nutrition->>'source_ref',p_nutrition->>'food_category',
   p_nutrition->>'record_description', p_nutrition->>'record_data_type',
   nullif(p_nutrition->'resolution','null'::jsonb));
  return v_new;
end;
$function$;


-- persist_correction(uuid,uuid,uuid[],uuid,jsonb,text)
CREATE OR REPLACE FUNCTION public.persist_correction(p_post_id uuid, p_job_id uuid, p_expected uuid[], p_through uuid, p_items jsonb, p_reply text)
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
  insert into public.item_nutrition(post_item_id,calories,protein_g,carbs_g,fat_g,fibre_g,sugar_g,sodium_mg,micronutrients,source_ref,food_category,record_description,record_data_type,resolution)
  select new_id,(row#>>'{nutrition,calories}')::numeric,(row#>>'{nutrition,protein_g}')::numeric,(row#>>'{nutrition,carbs_g}')::numeric,(row#>>'{nutrition,fat_g}')::numeric,
   (row#>>'{nutrition,fibre_g}')::numeric,(row#>>'{nutrition,sugar_g}')::numeric,(row#>>'{nutrition,sodium_mg}')::numeric,coalesce(row#>'{nutrition,micronutrients}','[]'::jsonb),row#>>'{nutrition,source_ref}',row#>>'{nutrition,food_category}',
   case when record_source.post_item_id is not null then record_source.record_description else row#>>'{nutrition,record_description}' end,
   case when record_source.post_item_id is not null then record_source.record_data_type else row#>>'{nutrition,record_data_type}' end,
   coalesce(nullif(row#>'{nutrition,resolution}','null'::jsonb),record_source.resolution)
  from (select 1) as one_row left join public.item_nutrition record_source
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


-- create_food_post(uuid,timestamp with time zone,text,numeric,jsonb,jsonb)
CREATE OR REPLACE FUNCTION public.create_food_post(p_user_id uuid, p_eaten_at timestamp with time zone, p_name text, p_grams numeric, p_nutrition jsonb, p_photo jsonb DEFAULT NULL::jsonb)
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
  insert into public.item_nutrition(post_item_id, calories, protein_g, carbs_g, fat_g, fibre_g, sugar_g, sodium_mg, micronutrients, source_ref,food_category,record_description,record_data_type,resolution)
  values (v_item, (p_nutrition->>'calories')::numeric, (p_nutrition->>'protein_g')::numeric, (p_nutrition->>'carbs_g')::numeric,
    (p_nutrition->>'fat_g')::numeric, (p_nutrition->>'fibre_g')::numeric, (p_nutrition->>'sugar_g')::numeric,
    (p_nutrition->>'sodium_mg')::numeric, coalesce(p_nutrition->'micronutrients', '[]'::jsonb), p_nutrition->>'source_ref',p_nutrition->>'food_category',
   p_nutrition->>'record_description', p_nutrition->>'record_data_type',
   nullif(p_nutrition->'resolution','null'::jsonb));
  if p_photo is not null then
    insert into public.post_media(post_id, storage_path, position, width, height, kind)
    values (v_post, p_photo->>'path', 0, (p_photo->>'width')::int, (p_photo->>'height')::int, 'photo');
  end if;
  return v_post;
end;
$function$;


-- copy_owned_post(uuid,timestamp with time zone)
CREATE OR REPLACE FUNCTION public.copy_owned_post(p_post_id uuid, p_eaten_at timestamp with time zone)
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
  insert into public.item_nutrition(post_item_id,calories,protein_g,carbs_g,fat_g,fibre_g,sugar_g,sodium_mg,micronutrients,source_ref,food_category,record_description,record_data_type,resolution)
  values (v_item,v_row.calories,v_row.protein_g,v_row.carbs_g,v_row.fat_g,v_row.fibre_g,v_row.sugar_g,v_row.sodium_mg,v_row.micronutrients,v_row.source_ref,v_row.food_category,
   v_row.record_description, v_row.record_data_type,
   v_row.resolution || jsonb_build_object('source','copied'));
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


-- apply_post_remainder(uuid,uuid,uuid,uuid[],jsonb,text)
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
  if not found or not (old.id=any(p_expected)) or (v->>'portion_grams')::numeric<0 or (v->>'not_eaten_grams')::numeric<coalesce(old.not_eaten_grams,0) or (v->>'portion_grams')::numeric+(v->>'not_eaten_grams')::numeric is distinct from old.portion_grams+coalesce(old.not_eaten_grams,0) then raise exception 'Invalid consumed difference' using errcode='22023';end if;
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


-- persist_photo_correction(uuid,uuid,uuid[],jsonb,text,jsonb)
CREATE OR REPLACE FUNCTION public.persist_photo_correction(p_post_id uuid, p_job_id uuid, p_expected uuid[], p_items jsonb, p_reply text, p_question jsonb DEFAULT NULL::jsonb)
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
  insert into public.item_nutrition(post_item_id,calories,protein_g,carbs_g,fat_g,fibre_g,sugar_g,sodium_mg,micronutrients,source_ref,food_category,record_description,record_data_type,resolution)
  select fresh,(row#>>'{nutrition,calories}')::numeric,(row#>>'{nutrition,protein_g}')::numeric,(row#>>'{nutrition,carbs_g}')::numeric,(row#>>'{nutrition,fat_g}')::numeric,(row#>>'{nutrition,fibre_g}')::numeric,(row#>>'{nutrition,sugar_g}')::numeric,(row#>>'{nutrition,sodium_mg}')::numeric,coalesce(row#>'{nutrition,micronutrients}','[]'),row#>>'{nutrition,source_ref}',row#>>'{nutrition,food_category}',
   case when record_source.post_item_id is not null then record_source.record_description else row#>>'{nutrition,record_description}' end,
   case when record_source.post_item_id is not null then record_source.record_data_type else row#>>'{nutrition,record_data_type}' end,
   coalesce(nullif(row#>'{nutrition,resolution}','null'::jsonb),record_source.resolution)
  from (select 1) as one_row left join public.item_nutrition record_source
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


-- apply_post_remainder(uuid,uuid,uuid,uuid[],jsonb,jsonb)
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
  if not found or not (old.id=any(p_expected)) or (v->>'portion_grams')::numeric<0 or (v->>'not_eaten_grams')::numeric<coalesce(old.not_eaten_grams,0) or (v->>'portion_grams')::numeric+(v->>'not_eaten_grams')::numeric is distinct from old.portion_grams+coalesce(old.not_eaten_grams,0) then raise exception 'Invalid consumed difference' using errcode='22023';end if;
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


-- persist_correction(uuid,uuid,uuid[],uuid,jsonb,jsonb)
CREATE OR REPLACE FUNCTION public.persist_correction(p_post_id uuid, p_job_id uuid, p_expected uuid[], p_through uuid, p_items jsonb, p_message jsonb)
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
  insert into public.item_nutrition(post_item_id,calories,protein_g,carbs_g,fat_g,fibre_g,sugar_g,sodium_mg,micronutrients,source_ref,food_category,record_description,record_data_type,resolution)
  select new_id,(row#>>'{nutrition,calories}')::numeric,(row#>>'{nutrition,protein_g}')::numeric,(row#>>'{nutrition,carbs_g}')::numeric,(row#>>'{nutrition,fat_g}')::numeric,
   (row#>>'{nutrition,fibre_g}')::numeric,(row#>>'{nutrition,sugar_g}')::numeric,(row#>>'{nutrition,sodium_mg}')::numeric,coalesce(row#>'{nutrition,micronutrients}','[]'::jsonb),row#>>'{nutrition,source_ref}',row#>>'{nutrition,food_category}',
   case when record_source.post_item_id is not null then record_source.record_description else row#>>'{nutrition,record_description}' end,
   case when record_source.post_item_id is not null then record_source.record_data_type else row#>>'{nutrition,record_data_type}' end,
   coalesce(nullif(row#>'{nutrition,resolution}','null'::jsonb),record_source.resolution)
  from (select 1) as one_row left join public.item_nutrition record_source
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


-- persist_photo_correction(uuid,uuid,uuid[],jsonb,jsonb,jsonb)
CREATE OR REPLACE FUNCTION public.persist_photo_correction(p_post_id uuid, p_job_id uuid, p_expected uuid[], p_items jsonb, p_message jsonb, p_question jsonb DEFAULT NULL::jsonb)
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
  insert into public.item_nutrition(post_item_id,calories,protein_g,carbs_g,fat_g,fibre_g,sugar_g,sodium_mg,micronutrients,source_ref,food_category,record_description,record_data_type,resolution)
  select fresh,(row#>>'{nutrition,calories}')::numeric,(row#>>'{nutrition,protein_g}')::numeric,(row#>>'{nutrition,carbs_g}')::numeric,(row#>>'{nutrition,fat_g}')::numeric,(row#>>'{nutrition,fibre_g}')::numeric,(row#>>'{nutrition,sugar_g}')::numeric,(row#>>'{nutrition,sodium_mg}')::numeric,coalesce(row#>'{nutrition,micronutrients}','[]'),row#>>'{nutrition,source_ref}',row#>>'{nutrition,food_category}',
   case when record_source.post_item_id is not null then record_source.record_description else row#>>'{nutrition,record_description}' end,
   case when record_source.post_item_id is not null then record_source.record_data_type else row#>>'{nutrition,record_data_type}' end,
   coalesce(nullif(row#>'{nutrition,resolution}','null'::jsonb),record_source.resolution)
  from (select 1) as one_row left join public.item_nutrition record_source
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


-- persist_removed_rebuild(uuid,uuid,uuid[],uuid[],uuid[],jsonb,jsonb)
CREATE OR REPLACE FUNCTION public.persist_removed_rebuild(p_post_id uuid, p_job_id uuid, p_expected uuid[], p_comments uuid[], p_photos uuid[], p_items jsonb, p_message jsonb)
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
  insert into public.item_nutrition(post_item_id,calories,protein_g,carbs_g,fat_g,fibre_g,sugar_g,sodium_mg,micronutrients,source_ref,food_category,record_description,record_data_type,resolution)
  select new_id,(n->>'calories')::numeric,(n->>'protein_g')::numeric,(n->>'carbs_g')::numeric,(n->>'fat_g')::numeric,(n->>'fibre_g')::numeric,(n->>'sugar_g')::numeric,(n->>'sodium_mg')::numeric,coalesce(n->'micronutrients','[]'::jsonb),n->>'source_ref',n->>'food_category',
   case when record_source.post_item_id is not null then record_source.record_description else n->>'record_description' end,
   case when record_source.post_item_id is not null then record_source.record_data_type else n->>'record_data_type' end,
   coalesce(nullif(n->'resolution','null'::jsonb),record_source.resolution)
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
end $function$;


-- persist_removed_rebuild(uuid,uuid,uuid[],uuid[],uuid[],jsonb,text)
CREATE OR REPLACE FUNCTION public.persist_removed_rebuild(p_post_id uuid, p_job_id uuid, p_expected uuid[], p_comments uuid[], p_photos uuid[], p_items jsonb, p_reply text)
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
  insert into public.item_nutrition(post_item_id,calories,protein_g,carbs_g,fat_g,fibre_g,sugar_g,sodium_mg,micronutrients,source_ref,food_category,record_description,record_data_type,resolution)
  select new_id,(n->>'calories')::numeric,(n->>'protein_g')::numeric,(n->>'carbs_g')::numeric,(n->>'fat_g')::numeric,(n->>'fibre_g')::numeric,(n->>'sugar_g')::numeric,(n->>'sodium_mg')::numeric,coalesce(n->'micronutrients','[]'::jsonb),n->>'source_ref',n->>'food_category',
   case when record_source.post_item_id is not null then record_source.record_description else n->>'record_description' end,
   case when record_source.post_item_id is not null then record_source.record_data_type else n->>'record_data_type' end,
   coalesce(nullif(n->'resolution','null'::jsonb),record_source.resolution)
  from (select 1) as one_row left join public.item_nutrition record_source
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


-- persist_analysis_initial(uuid,jsonb,text)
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

    insert into public.item_nutrition(
      post_item_id, calories, protein_g, carbs_g, fat_g, fibre_g, sugar_g,
      sodium_mg, micronutrients, source_ref,food_category
    ,record_description,record_data_type,resolution)
  values (
      v_item_id,
      (v_item #>> '{nutrition,calories}')::numeric,
      (v_item #>> '{nutrition,protein_g}')::numeric,
      (v_item #>> '{nutrition,carbs_g}')::numeric,
      (v_item #>> '{nutrition,fat_g}')::numeric,
      (v_item #>> '{nutrition,fibre_g}')::numeric,
      (v_item #>> '{nutrition,sugar_g}')::numeric,
      (v_item #>> '{nutrition,sodium_mg}')::numeric,
      coalesce(nullif(v_item #> '{nutrition,micronutrients}', 'null'::jsonb), '[]'::jsonb),
      v_item #>> '{nutrition,source_ref}', v_item #>> '{nutrition,food_category}'
    ,
   v_item#>>'{nutrition,record_description}', v_item#>>'{nutrition,record_data_type}',
   nullif(v_item#>'{nutrition,resolution}','null'::jsonb));
  end loop;

  insert into public.post_comments (post_id, author, body)
  select p_post_id, 'model', p_summary
  where not exists (
    select 1 from public.post_comments where post_id = p_post_id and author = 'model'
  );

  update public.posts set status = 'ready' where id = p_post_id;
end;
$function$;


-- persist_analysis_initial(uuid,jsonb,jsonb)
CREATE OR REPLACE FUNCTION public.persist_analysis_initial(p_post_id uuid, p_items jsonb, p_message jsonb)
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

    insert into public.item_nutrition(
      post_item_id, calories, protein_g, carbs_g, fat_g, fibre_g, sugar_g,
      sodium_mg, micronutrients, source_ref,food_category
    ,record_description,record_data_type,resolution)
  values (
      v_item_id,
      (v_item #>> '{nutrition,calories}')::numeric,
      (v_item #>> '{nutrition,protein_g}')::numeric,
      (v_item #>> '{nutrition,carbs_g}')::numeric,
      (v_item #>> '{nutrition,fat_g}')::numeric,
      (v_item #>> '{nutrition,fibre_g}')::numeric,
      (v_item #>> '{nutrition,sugar_g}')::numeric,
      (v_item #>> '{nutrition,sodium_mg}')::numeric,
      coalesce(nullif(v_item #> '{nutrition,micronutrients}', 'null'::jsonb), '[]'::jsonb),
      v_item #>> '{nutrition,source_ref}', v_item #>> '{nutrition,food_category}'
    ,
   v_item#>>'{nutrition,record_description}', v_item#>>'{nutrition,record_data_type}',
   nullif(v_item#>'{nutrition,resolution}','null'::jsonb));
  end loop;

  perform public.append_meal_summary(p_post_id,p_message);

  update public.posts set status = 'ready' where id = p_post_id;
end;
$function$;


-- copy_owned_saved_meal(uuid,timestamp with time zone)
CREATE OR REPLACE FUNCTION public.copy_owned_saved_meal(p_id uuid, p_eaten_at timestamp with time zone)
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
  insert into public.item_nutrition(post_item_id,calories,protein_g,carbs_g,fat_g,fibre_g,sugar_g,sodium_mg,micronutrients,source_ref,food_category,record_description,record_data_type,resolution)
  values (v_item,(v_n->>'calories')::numeric,(v_n->>'protein_g')::numeric,(v_n->>'carbs_g')::numeric,(v_n->>'fat_g')::numeric,(v_n->>'fibre_g')::numeric,(v_n->>'sugar_g')::numeric,(v_n->>'sodium_mg')::numeric,coalesce(v_n->'micronutrients','[]'::jsonb),v_n->>'source_ref',v_n->>'food_category',
   v_n->>'record_description', v_n->>'record_data_type',
   nullif(v_n->'resolution','null'::jsonb) || jsonb_build_object('source','copied'));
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


-- correct_barcode_item(uuid,uuid,text,text,numeric,text,jsonb,jsonb)
CREATE OR REPLACE FUNCTION public.correct_barcode_item(p_post uuid, p_user uuid, p_gtin text, p_name text, p_amount numeric, p_unit text, p_nutrition jsonb, p_message jsonb)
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
 insert into public.item_nutrition(post_item_id,calories,protein_g,carbs_g,fat_g,fibre_g,sugar_g,sodium_mg,micronutrients,source_ref,food_category,record_description,record_data_type,resolution)
  values (fresh,(p_nutrition->>'calories')::numeric,(p_nutrition->>'protein_g')::numeric,(p_nutrition->>'carbs_g')::numeric,(p_nutrition->>'fat_g')::numeric,(p_nutrition->>'fibre_g')::numeric,(p_nutrition->>'sugar_g')::numeric,(p_nutrition->>'sodium_mg')::numeric,coalesce(p_nutrition->'micronutrients','[]'),p_nutrition->>'source_ref',p_nutrition->>'food_category',
   p_nutrition->>'record_description', p_nutrition->>'record_data_type',
   nullif(p_nutrition->'resolution','null'::jsonb));
 update public.posts set status='queued',fail_reason=null where id=p_post;
 insert into public.jobs(post_id,kind,priority,status) select p_post,'recompute',100,'queued' where not exists(select 1 from public.jobs where post_id=p_post and kind='recompute' and status='queued');
 if p_message->>'code' is distinct from 'productCorrected' or p_message#>>'{values,name}' is distinct from p_name then raise exception 'Invalid product note' using errcode='22023';end if;
 insert into public.post_comments(post_id,author,message) values(p_post,'model',p_message);
 return fresh;
end $function$;


-- correct_barcode_item(uuid,uuid,text,text,numeric,text,jsonb)
CREATE OR REPLACE FUNCTION public.correct_barcode_item(p_post uuid, p_user uuid, p_gtin text, p_name text, p_amount numeric, p_unit text, p_nutrition jsonb)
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
 insert into public.item_nutrition(post_item_id,calories,protein_g,carbs_g,fat_g,fibre_g,sugar_g,sodium_mg,micronutrients,source_ref,food_category,record_description,record_data_type,resolution)
  values (fresh,(p_nutrition->>'calories')::numeric,(p_nutrition->>'protein_g')::numeric,(p_nutrition->>'carbs_g')::numeric,(p_nutrition->>'fat_g')::numeric,(p_nutrition->>'fibre_g')::numeric,(p_nutrition->>'sugar_g')::numeric,(p_nutrition->>'sodium_mg')::numeric,coalesce(p_nutrition->'micronutrients','[]'),p_nutrition->>'source_ref',p_nutrition->>'food_category',
   p_nutrition->>'record_description', p_nutrition->>'record_data_type',
   nullif(p_nutrition->'resolution','null'::jsonb));
 update public.posts set status='queued',fail_reason=null where id=p_post;
 insert into public.jobs(post_id,kind,priority,status) select p_post,'recompute',100,'queued' where not exists(select 1 from public.jobs where post_id=p_post and kind='recompute' and status='queued');
 insert into public.post_comments(post_id,author,body) values(p_post,'model','Product corrected to '||p_name||'.');
 return fresh;
end $function$;


-- One server-only fact writer shared by initial analysis and removal rebuilds.
create function public.write_identification_facts(
 p_post_id uuid,p_job_id uuid,p_identify_model text,p_identify_host text,p_is_label boolean,p_open_identify_failed boolean
) returns void language plpgsql security definer set search_path=public,pg_temp as $$
begin
 -- Match fail_job, discard and correction: acquire the post before the job.
 perform 1 from public.posts where id=p_post_id for update;
 if not found then raise exception 'Identification job no longer owns meal' using errcode='PT409';end if;
 perform 1 from public.jobs where id=p_job_id and post_id=p_post_id and status='running' for update;
 if not found or not public.post_work_matches(p_post_id,p_job_id) then
  raise exception 'Identification job no longer owns meal' using errcode='PT409';
 end if;
 if p_is_label is null or p_open_identify_failed is null
 or (p_open_identify_failed and (p_identify_host is distinct from 'meta' or p_is_label))
 or (p_is_label and (p_identify_model is not null or p_identify_host is not null)) then
  raise exception 'Invalid identify fallback fact' using errcode='22023';
 end if;
 update public.posts set identify_model=p_identify_model,identify_host=p_identify_host,open_identify_failed=p_open_identify_failed where id=p_post_id;
end $$;
revoke all on function public.write_identification_facts(uuid,uuid,text,text,boolean,boolean) from public,anon,authenticated,service_role;

-- One atomic entry point for the analysis and its identify fallback fact.
-- Existing owned RPCs retain job/revision fences; retries never rewrite a committed fact.
create function public.persist_analysis_with_facts(
 p_post_id uuid,p_job_id uuid,p_items jsonb,p_summary text,p_needs_input jsonb,
 p_identify_model text,p_identify_host text,p_is_label boolean,p_open_identify_failed boolean,p_question jsonb
) returns boolean language plpgsql security definer set search_path=public,pg_temp as $$
declare initialized timestamptz; published boolean:=true;
begin
 select analysis_initialized_at into initialized from public.posts where id=p_post_id for update;
 if not found then raise exception 'Post not found' using errcode='42501';end if;
 perform 1 from public.jobs where id=p_job_id and post_id=p_post_id and status='running' for update;
 if not found then raise exception 'Analysis job no longer owns meal' using errcode='PT409';end if;
 if p_question is not null then
  published:=public.persist_analysis_with_question(p_post_id,p_job_id,p_items,p_summary,p_question,p_identify_model,p_identify_host,p_is_label);
 else
  perform public.persist_approximated_analysis(p_post_id,p_job_id,p_items,p_summary,p_needs_input,p_identify_model,p_identify_host,p_is_label);
 end if;
 if initialized is null then perform public.write_identification_facts(p_post_id,p_job_id,p_identify_model,p_identify_host,p_is_label,p_open_identify_failed);end if;
 return published;
end $$;
revoke all on function public.persist_analysis_with_facts(uuid,uuid,jsonb,text,jsonb,text,text,boolean,boolean,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.persist_analysis_with_facts(uuid,uuid,jsonb,text,jsonb,text,text,boolean,boolean,jsonb) to service_role;

-- Traces are diagnostic only; no working-data exception or old MEXT function remains.
create or replace function public.retention_trace_candidates(p_now timestamptz)
returns table(id uuid,rule text,kind text,day date,started_at timestamptz)
language sql stable security definer set search_path=public,pg_temp as $$
 select c.id,'older_30d',c.kind,(c.started_at at time zone 'UTC')::date,c.started_at
 from public.model_calls c where c.started_at<p_now-interval '30 days'
$$;
commit;
