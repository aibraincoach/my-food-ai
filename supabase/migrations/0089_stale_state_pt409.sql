-- #1334: generated from applied local replay; only stale-state codes change.
-- Original bodies pinned before any replacement; no dynamic rewriting at apply.
begin;
set local lock_timeout='1s';
set local statement_timeout='5s';
do $guard$
declare expected record;actual text;
begin
 for expected in select * from(values
  ('public.apply_post_remainder(uuid, uuid, uuid, uuid[], jsonb, text)','2baed797dbf7d86d8f3f4b4c81e90f23'),
  ('public.complete_empty_correction(uuid, uuid)','a61ba0902c077e5b772ecee1744a224c'),
  ('public.correct_barcode_item(uuid, uuid, text, text, numeric, text, jsonb)','8901b434c95e2b5c8433d4d8ec1af954'),
  ('public.edit_post_item(uuid, uuid, text, uuid, text, numeric, jsonb)','a64780eeae0746fd11817d2715bd4d5a'),
  ('public.fail_job(uuid, text, boolean)','641b508e5cab916833bb2571adccb193'),
  ('public.persist_correction(uuid, uuid, uuid[], uuid, jsonb, text)','a198b27e78b49cdd9fb1cc13e1fd8cd8'),
  ('public.persist_owned_analysis(uuid, uuid, jsonb, text, jsonb)','e282aa16976ac4ae0e7cfa24556e623e'),
  ('public.persist_photo_correction(uuid, uuid, uuid[], jsonb, text, jsonb)','c295dfb8c9ca75233a31716602bd3aee'),
  ('public.persist_removed_rebuild(uuid, uuid, uuid[], uuid[], uuid[], jsonb, text)','7763d9865990fbb2ac1f1b19e42f148d'),
  ('public.requeue_rate_limited_job(uuid, timestamp with time zone, text)','7282b7948d186337472c9a2fc25e664d')
 )as bodies(signature,body_md5)loop
  select prosrc into actual from pg_proc where oid=to_regprocedure(expected.signature);
  if actual is null or md5(actual)<>expected.body_md5 then raise exception '0089 unexpected writer state: %',expected.signature using errcode='22023';end if;
 end loop;
end $guard$;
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
  insert into public.item_nutrition(post_item_id,calories,protein_g,carbs_g,fat_g,fibre_g,sugar_g,sodium_mg,micronutrients,source_ref,food_category)
   values(new_id,(n->>'calories')::numeric,(n->>'protein_g')::numeric,(n->>'carbs_g')::numeric,(n->>'fat_g')::numeric,(n->>'fibre_g')::numeric,(n->>'sugar_g')::numeric,(n->>'sodium_mg')::numeric,coalesce(n->'micronutrients','[]'::jsonb),n->>'source_ref',n->>'food_category');
 end loop;
 insert into public.post_comments(post_id,author,body) values(p_post_id,'model',p_reply);
 update public.jobs set payload=payload||jsonb_build_object('remainder_applied',true,'leftover_items',p_items,'leftover_reply',p_reply) where id=p_job_id;
 return true;
end $function$;

CREATE OR REPLACE FUNCTION public.complete_empty_correction(p_post_id uuid, p_job_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare applied uuid[]; sequence bigint;
begin
 perform 1 from public.posts where id=p_post_id for update;
 if not found then raise exception 'Post missing' using errcode='42501';end if;
 if not public.post_work_matches(p_post_id,p_job_id) then raise exception 'Correction job no longer owns this meal' using errcode='PT409';end if;
 if not exists(select 1 from public.jobs where id=p_job_id and post_id=p_post_id and kind='correct' and status='running') then
  raise exception 'Correction job missing' using errcode='22023';end if;
 select coalesce(array_agg(distinct value::uuid),array[]::uuid[]) into applied
 from public.jobs j cross join lateral jsonb_array_elements_text(coalesce(j.payload->'correction_pending_ids','[]'::jsonb))
 where j.post_id=p_post_id and j.kind='correct' and j.payload->>'correction_applied'='true';
 if exists(select 1 from public.post_comments where post_id=p_post_id and author='user' and not(id=any(applied))) then return false;end if;
 select coalesce(max((payload->>'correction_sequence')::bigint),0) into sequence from public.jobs
 where post_id=p_post_id and kind='correct' and payload->>'correction_applied'='true';
 update public.jobs set payload=payload||jsonb_build_object('correction_applied',true,'correction_sequence',sequence,'correction_pending_ids','[]'::jsonb)
 where id=p_job_id;
 return true;
end $function$;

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
 insert into public.item_nutrition(post_item_id,calories,protein_g,carbs_g,fat_g,fibre_g,sugar_g,sodium_mg,micronutrients,source_ref,food_category)
 values(fresh,(p_nutrition->>'calories')::numeric,(p_nutrition->>'protein_g')::numeric,(p_nutrition->>'carbs_g')::numeric,(p_nutrition->>'fat_g')::numeric,(p_nutrition->>'fibre_g')::numeric,(p_nutrition->>'sugar_g')::numeric,(p_nutrition->>'sodium_mg')::numeric,coalesce(p_nutrition->'micronutrients','[]'),p_nutrition->>'source_ref',p_nutrition->>'food_category');
 update public.posts set status='queued',fail_reason=null where id=p_post;
 insert into public.jobs(post_id,kind,priority,status) select p_post,'recompute',100,'queued' where not exists(select 1 from public.jobs where post_id=p_post and kind='recompute' and status='queued');
 insert into public.post_comments(post_id,author,body) values(p_post,'model','Product corrected to '||p_name||'.');
 return fresh;
end $function$;

CREATE OR REPLACE FUNCTION public.edit_post_item(p_post_id uuid, p_user_id uuid, p_action text, p_item_id uuid, p_name text, p_portion_grams numeric, p_box jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_old public.post_items;
  v_new uuid;
  v_name text;
  v_grams numeric;
  v_width integer;
  v_height integer;
  v_initialized timestamptz;
begin
  select analysis_initialized_at into v_initialized from public.posts where id = p_post_id and user_id = p_user_id for update;
  if not found then raise exception 'Post not found' using errcode = '42501'; end if;
  if v_initialized is null then raise exception 'Initial meal analysis must complete before editing' using errcode='55000';end if;
  if p_action is null or p_action not in ('rename', 'portion', 'remove', 'add') then
    raise exception 'Invalid item action' using errcode = '22023';
  end if;
  if p_action <> 'add' then
    select * into v_old from public.post_items
      where id = p_item_id and post_id = p_post_id and superseded_at is null for update;
    if not found then raise exception 'Item changed; reload before editing' using errcode = 'PT409'; end if;
  elsif p_item_id is not null then
    raise exception 'New items do not have an existing ID' using errcode = '22023';
  end if;
  if p_action <> 'remove' then
    v_name := btrim(coalesce(p_name, v_old.name));
    v_grams := coalesce(p_portion_grams, v_old.portion_grams);
    if v_name is null or length(v_name) = 0 or length(v_name) > 160 then
      raise exception 'Name must contain 1 to 160 characters' using errcode = '22023';
    end if;
    if v_grams is null or v_grams <= 0 or v_grams > 100000 then
      raise exception 'Portion must be between 0 and 100000 grams' using errcode = '22023';
    end if;
    if p_action = 'add' and p_box is not null then
      select width, height into v_width, v_height from public.post_media
        where post_id = p_post_id order by position limit 1;
      if jsonb_typeof(p_box) <> 'object' or
        not (p_box ?& array['left','top','right','bottom']) or
        jsonb_typeof(p_box->'left') <> 'number' or jsonb_typeof(p_box->'top') <> 'number' or
        jsonb_typeof(p_box->'right') <> 'number' or jsonb_typeof(p_box->'bottom') <> 'number' or
        v_width is null or v_height is null or
        (p_box->>'left')::numeric < 0 or (p_box->>'top')::numeric < 0 or
        (p_box->>'right')::numeric <= (p_box->>'left')::numeric or
        (p_box->>'bottom')::numeric <= (p_box->>'top')::numeric or
        (p_box->>'right')::numeric > v_width or (p_box->>'bottom')::numeric > v_height then
        raise exception 'Invalid photo box' using errcode = '22023';
      end if;
    end if;
    insert into public.post_items (post_id, name, portion_text, portion_grams, box, mask_path, confidence, source, supersedes)
    values (p_post_id, v_name, v_grams::text || ' g', v_grams,
      case when p_action = 'add' then p_box else v_old.box end,
      v_old.mask_path, v_old.confidence, 'user', v_old.id)
    returning id into v_new;
  end if;
  if p_action <> 'add' then update public.post_items set superseded_at = now() where id = v_old.id; end if;
  update public.posts set status = 'queued', fail_reason = null where id = p_post_id;
  insert into public.jobs(post_id, kind, priority, status)
  select p_post_id, 'recompute', 100, 'queued'
  where not exists (select 1 from public.jobs where post_id = p_post_id and kind = 'recompute' and status = 'queued');
  return v_new;
end;
$function$;

CREATE OR REPLACE FUNCTION public.fail_job(p_job_id uuid, p_message text, p_retriable boolean)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare v_job public.jobs; owns boolean; initial_post_id uuid;
begin
 -- Match discard/edit/publication lock order: post before job. A discard may
 -- delete the job while this waits; that is already a terminal outcome.
 select post_id into initial_post_id from public.jobs where id=p_job_id;
 if not found then return;end if;
 if initial_post_id is not null then perform 1 from public.posts where id=initial_post_id for update;end if;
 select * into v_job from public.jobs where id=p_job_id for update;
 if not found then return;end if;
 if v_job.post_id is distinct from initial_post_id then raise exception 'Job post changed' using errcode='PT409';end if;
 if v_job.status<>'running' then raise exception 'fail_job requires a running job';end if;
 owns:=public.post_work_matches(v_job.post_id,case when coalesce((v_job.payload->>'post_ownership')::boolean,false) then v_job.id else null end);
 if not p_retriable or v_job.attempts>=3 then
  update public.jobs set status='error',finished_at=clock_timestamp(),error=p_message where id=p_job_id;
  if owns and v_job.kind<>'card_backfill' then
   update public.posts set status='failed',fail_reason=split_part(p_message,E'\n',1) where id=v_job.post_id;
  end if;
 else
  update public.jobs set status='queued',finished_at=null,error=p_message,
   run_after=clock_timestamp()+interval '30 seconds'*power(2,v_job.attempts-1) where id=p_job_id;
 end if;
end $function$;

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
  insert into public.item_nutrition(post_item_id,calories,protein_g,carbs_g,fat_g,fibre_g,sugar_g,sodium_mg,micronutrients,source_ref,food_category)
  values(new_id,(row#>>'{nutrition,calories}')::numeric,(row#>>'{nutrition,protein_g}')::numeric,(row#>>'{nutrition,carbs_g}')::numeric,(row#>>'{nutrition,fat_g}')::numeric,
   (row#>>'{nutrition,fibre_g}')::numeric,(row#>>'{nutrition,sugar_g}')::numeric,(row#>>'{nutrition,sodium_mg}')::numeric,coalesce(row#>'{nutrition,micronutrients}','[]'::jsonb),row#>>'{nutrition,source_ref}',row#>>'{nutrition,food_category}');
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

CREATE OR REPLACE FUNCTION public.persist_owned_analysis(p_post_id uuid, p_job_id uuid, p_items jsonb, p_summary text, p_needs_input jsonb DEFAULT NULL::jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
begin
 perform 1 from public.posts where id=p_post_id for update;
 if not public.post_work_matches(p_post_id,p_job_id) then raise exception 'Analysis job no longer owns this meal' using errcode='PT409';end if;
 if p_needs_input is null then perform public.persist_analysis(p_post_id,p_items,p_summary);
 else perform public.persist_analysis_question(p_post_id,p_items,p_summary,p_needs_input);end if;
end $function$;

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
  insert into public.item_nutrition(post_item_id,calories,protein_g,carbs_g,fat_g,fibre_g,sugar_g,sodium_mg,micronutrients,source_ref,food_category) values(fresh,(row#>>'{nutrition,calories}')::numeric,(row#>>'{nutrition,protein_g}')::numeric,(row#>>'{nutrition,carbs_g}')::numeric,(row#>>'{nutrition,fat_g}')::numeric,(row#>>'{nutrition,fibre_g}')::numeric,(row#>>'{nutrition,sugar_g}')::numeric,(row#>>'{nutrition,sodium_mg}')::numeric,coalesce(row#>'{nutrition,micronutrients}','[]'),row#>>'{nutrition,source_ref}',row#>>'{nutrition,food_category}');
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
  insert into public.item_nutrition select (jsonb_populate_record(null::public.item_nutrition,
   n||jsonb_build_object('post_item_id',new_id,'micronutrients',coalesce(n->'micronutrients','[]'::jsonb)))).*;
 end loop;
 insert into public.post_comments(post_id,author,body) values(p_post_id,'model',p_reply);
 update public.jobs set payload=payload||jsonb_build_object('removal_rebuilt',true) where id=p_job_id;
 -- Include these messages in future correction windows without re-applying them.
 insert into public.jobs(post_id,kind,status,priority,payload,finished_at)
 values(p_post_id,'correct','finished',100,jsonb_build_object('correction_applied',true,'correction_pending_ids',to_jsonb(p_comments),'correction_sequence',coalesce((select max((payload->>'correction_sequence')::bigint) from public.jobs where post_id=p_post_id and kind='correct' and payload->>'correction_applied'='true'),0)+1),now());
 perform set_config('mfa.reset_leftovers','off',true);
 return true;
end $function$;

CREATE OR REPLACE FUNCTION public.requeue_rate_limited_job(p_job_id uuid, p_retry_at timestamp with time zone, p_message text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare current_job public.jobs; initial_post_id uuid; owns boolean;
begin
 if p_retry_at is null then raise exception 'A retry time is required';end if;
 select post_id into initial_post_id from public.jobs where id=p_job_id;
 if not found then return;end if;
 if initial_post_id is not null then perform 1 from public.posts where id=initial_post_id for update;end if;
 select * into current_job from public.jobs where id=p_job_id for update;
 if not found then return;end if;
 if current_job.post_id is distinct from initial_post_id then raise exception 'Job post changed' using errcode='PT409';end if;
 if current_job.status<>'running' then raise exception 'Requeue requires a running job';end if;
 owns:=public.post_work_matches(current_job.post_id,case when coalesce((current_job.payload->>'post_ownership')::boolean,false) then current_job.id else null end);
 if current_job.post_id is not null and not owns then
  update public.jobs set status='finished',finished_at=clock_timestamp(),error='Superseded rate-limited job' where id=p_job_id;
  return;
 end if;
 if owns and current_job.kind<>'card_backfill' then
  -- Fixed public state, never provider diagnostics. claim_post_job clears it
  -- when the deferred attempt actually becomes eligible and starts again.
  update public.posts set fail_reason='fdc: rate limited' where id=current_job.post_id;
 end if;
 update public.jobs set status='queued',started_at=null,finished_at=null,error=p_message,
  attempts=greatest(attempts-1,0),run_after=greatest(p_retry_at,clock_timestamp()+interval '1 second') where id=p_job_id;
end $function$;

do $zero$ begin if exists(select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.prokind='f' and p.prosrc ~* '40001|serialization_failure')then raise exception '0089 found retrying SQLSTATE in public function' using errcode='22023';end if;end $zero$;
commit;
