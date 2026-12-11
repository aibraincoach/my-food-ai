-- Compose snapshot semantics onto the live0125 hidden-name writers.
-- Never apply an old0119 operator against these definitions.
begin;set local lock_timeout='1s';set local statement_timeout='5s';
do $before$begin
 if(select md5(prosrc)from pg_proc where oid=to_regprocedure('public.apply_post_remainder(uuid,uuid,uuid,uuid[],jsonb,jsonb)'))is distinct from 'ef66090babaeebe48ea6b75449462691'then raise exception '0131 current remainder writer changed: public.apply_post_remainder(uuid,uuid,uuid,uuid[],jsonb,jsonb)'using errcode='22023';end if;
 if(select md5(prosrc)from pg_proc where oid=to_regprocedure('public.apply_post_remainder(uuid,uuid,uuid,uuid[],jsonb,text)'))is distinct from '205fa6806f9d0b47bc44f183eb1f8cd0'then raise exception '0131 current remainder writer changed: public.apply_post_remainder(uuid,uuid,uuid,uuid[],jsonb,text)'using errcode='22023';end if;
end $before$;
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
 select * into j from public.jobs where id=p_job_id and post_id=p_post_id and status='running' and (kind='remainder' or (kind='recompute' and payload->>'leftovers_removal'='true' and payload->>'reason'='leftovers_snapshot_removed' and payload->>'post_ownership'='true')) for update;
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
  insert into public.item_nutrition(post_item_id,calories,protein_g,carbs_g,fat_g,fibre_g,sugar_g,sodium_mg,micronutrients,source_ref,food_category,record_description,record_data_type,resolution,name_ja)
  select new_id,(n->>'calories')::numeric,(n->>'protein_g')::numeric,(n->>'carbs_g')::numeric,(n->>'fat_g')::numeric,(n->>'fibre_g')::numeric,(n->>'sugar_g')::numeric,(n->>'sodium_mg')::numeric,coalesce(n->'micronutrients','[]'::jsonb),n->>'source_ref',n->>'food_category',
   case when record_source.post_item_id is not null then record_source.record_description else n->>'record_description' end,
   case when record_source.post_item_id is not null then record_source.record_data_type else n->>'record_data_type' end,
   coalesce(nullif(n->'resolution','null'::jsonb),record_source.resolution), case when (n)?'name_ja' then public.read_item_name_ja((n)->'name_ja') when record_source.post_item_id is not null and exists(select 1 from public.post_items lineage where lineage.id=record_source.post_item_id and lineage.name=old.name) then record_source.name_ja else null end
  from (select 1) as one_row left join public.item_nutrition record_source
    on record_source.post_item_id=old.id and record_source.source_ref=n->>'source_ref';
 end loop;
 perform public.append_meal_summary(p_post_id,p_message);
 update public.jobs set payload=payload||jsonb_build_object('remainder_applied',true,'leftover_items',p_items,'leftover_message',p_message) where id=p_job_id;
 return true;
end $function$;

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
  insert into public.item_nutrition(post_item_id,calories,protein_g,carbs_g,fat_g,fibre_g,sugar_g,sodium_mg,micronutrients,source_ref,food_category,record_description,record_data_type,resolution,name_ja)
  select new_id,(n->>'calories')::numeric,(n->>'protein_g')::numeric,(n->>'carbs_g')::numeric,(n->>'fat_g')::numeric,(n->>'fibre_g')::numeric,(n->>'sugar_g')::numeric,(n->>'sodium_mg')::numeric,coalesce(n->'micronutrients','[]'::jsonb),n->>'source_ref',n->>'food_category',
   case when record_source.post_item_id is not null then record_source.record_description else n->>'record_description' end,
   case when record_source.post_item_id is not null then record_source.record_data_type else n->>'record_data_type' end,
   coalesce(nullif(n->'resolution','null'::jsonb),record_source.resolution), case when (n)?'name_ja' then public.read_item_name_ja((n)->'name_ja') when record_source.post_item_id is not null and exists(select 1 from public.post_items lineage where lineage.id=record_source.post_item_id and lineage.name=old.name) then record_source.name_ja else null end
  from (select 1) as one_row left join public.item_nutrition record_source
    on record_source.post_item_id=old.id and record_source.source_ref=n->>'source_ref';
 end loop;
 insert into public.post_comments(post_id,author,body) values(p_post_id,'model',p_reply);
 update public.jobs set payload=payload||jsonb_build_object('remainder_applied',true,'leftover_items',p_items,'leftover_reply',p_reply) where id=p_job_id;
 return true;
end $function$;

do $after$begin
 if(select md5(prosrc)from pg_proc where oid=to_regprocedure('public.apply_post_remainder(uuid,uuid,uuid,uuid[],jsonb,jsonb)'))is distinct from '4ad04a48d40d33297b4ad0254f020bd4'then raise exception '0131 composed remainder writer mismatch: public.apply_post_remainder(uuid,uuid,uuid,uuid[],jsonb,jsonb)'using errcode='22023';end if;
 if(select md5(prosrc)from pg_proc where oid=to_regprocedure('public.apply_post_remainder(uuid,uuid,uuid,uuid[],jsonb,text)'))is distinct from 'cccbbd4e32968e93afa21b301fe351ce'then raise exception '0131 composed remainder writer mismatch: public.apply_post_remainder(uuid,uuid,uuid,uuid[],jsonb,text)'using errcode='22023';end if;
end $after$;
-- The request prepares retained quantities outside the lock, then compares an
-- opaque SQL version under the same post/item/nutrition locks as the writers.
create function public.leftovers_removal_snapshot(p_post_id uuid,p_user_id uuid) returns jsonb
language sql volatile security definer set search_path=public,pg_temp set timezone='UTC' set statement_timeout='5s' as $$
 select state||jsonb_build_object('version',md5(state::text)) from (
 select jsonb_build_object('post',jsonb_build_object('status',p.status,'fail_reason',p.fail_reason,'active_job_id',p.active_job_id),
 'items',coalesce((select jsonb_agg(to_jsonb(i)||jsonb_build_object('nutrition',to_jsonb(n)) order by i.id) from public.current_post_items i left join public.item_nutrition n on n.post_item_id=i.id where i.post_id=p.id),'[]'::jsonb),
 'photos',coalesce((select jsonb_agg(to_jsonb(m) order by m.position,m.id) from public.post_media m where m.post_id=p.id and m.kind='photo'),'[]'::jsonb),
 'receipts',coalesce((select jsonb_agg(to_jsonb(r) order by r.created_at desc,r.id desc) from (
  select distinct on(j.payload->>'remainder_photo_id') j.id,j.created_at,j.payload from public.jobs j
  where j.post_id=p.id and j.kind='remainder' and j.payload->>'remainder_applied'='true' and j.payload->>'leftovers_removal' is distinct from 'true'
   and exists(select 1 from public.post_media m where m.post_id=p.id and m.id::text=j.payload->>'remainder_photo_id' and m.not_eaten and m.kind='photo')
  order by j.payload->>'remainder_photo_id',j.created_at desc,j.id desc
 ) r),'[]'::jsonb),
 'lineage',coalesce((with recursive chain as (
  select i.id,i.supersedes,array[i.id] visited,0 depth from public.current_post_items i where i.post_id=p.id
  union all select old.id,old.supersedes,c.visited||old.id,c.depth+1 from chain c join public.post_items old on old.id=c.supersedes and old.post_id=p.id where c.depth<128 and not old.id=any(c.visited)
 ) select jsonb_agg(to_jsonb(history) order by history.id) from (
  select distinct i.id,i.supersedes,i.name,i.portion_grams,to_jsonb(n) nutrition from chain c join public.post_items i on i.id=c.id left join public.item_nutrition n on n.post_item_id=i.id order by i.id limit 513
 ) history),'[]'::jsonb))
 from public.posts p where p.id=p_post_id and p.user_id=p_user_id and p.deleted_at is null
 ) captured(state)
$$;
revoke all on function public.leftovers_removal_snapshot(uuid,uuid) from public,anon,authenticated;
grant execute on function public.leftovers_removal_snapshot(uuid,uuid) to service_role;

create function public.remove_leftovers_snapshot(p_post_id uuid,p_user_id uuid,p_photo_id uuid,p_version text,p_target_job_id uuid,p_items jsonb,p_message jsonb) returns boolean
language plpgsql security definer set search_path=public,pg_temp set lock_timeout='1s' set statement_timeout='5s' as $$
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
  -- Drop stale rendered cards; a card-only job reads the already committed
  -- numbers. No nutrition rebuild, model call or push is queued.
  delete from public.post_media where post_id=meal.id and kind='card';
  insert into public.jobs(post_id,kind,status,priority,payload) values(meal.id,'card_backfill','queued',200,jsonb_build_object('leftovers_removal',true));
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
end $$;
revoke all on function public.remove_leftovers_snapshot(uuid,uuid,uuid,text,uuid,jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.remove_leftovers_snapshot(uuid,uuid,uuid,text,uuid,jsonb,jsonb) to service_role;
-- Retire the authenticated asynchronous leftovers removal path. Food/correction
-- behavior remains the same; the verified request uses the service snapshot RPC.
create or replace function public.owner_remove_post_data(p_action text,p_id uuid,p_paths text[] default '{}') returns boolean
language plpgsql security definer set search_path=public,pg_temp as $$
declare post public.posts; photo public.post_media; comment public.post_comments; prefix text; cleanup_id uuid; rebuild_id uuid;
begin
 if auth.uid() is null then return false;end if;
 if p_action='delete' then
  select * into post from public.posts where id=p_id and user_id=auth.uid() for update;
 elsif p_action='media' then
  select * into photo from public.post_media where id=p_id and kind='photo';
  if not found then return false;end if;
  select * into post from public.posts where id=photo.post_id and user_id=auth.uid() for update;
 elsif p_action='correction' then
  select * into comment from public.post_comments where id=p_id and author='user' and reverted_at is null;
  if not found then return false;end if;
  select * into post from public.posts where id=comment.post_id and user_id=auth.uid() for update;
 else return false;
 end if;
 if not found then return false;end if;
 if post.deleted_at is not null then return false;end if;
 if p_action='delete' then
  update public.posts set deleted_at=now() where id=post.id;
  return true;
 end if;
 if post.status<>'ready' then return false;end if;
 if p_action='media' then
  -- Re-read under the parent lock used by all attachment/removal operations.
  select * into photo from public.post_media where id=p_id and post_id=post.id and kind='photo' for update;
  if not found then return false;end if;
  if photo.not_eaten then raise exception 'Leftovers removal requires the snapshot route' using errcode='55000';end if;
  if not photo.not_eaten and (select count(*) from public.post_media where post_id=post.id and kind='photo' and not not_eaten)<=1 then raise exception 'Last food photo cannot be removed' using errcode='PT409';end if;
  prefix:=auth.uid()::text||'/'||post.id::text||'/';
  if left(photo.storage_path,length(prefix))<>prefix or '..'=any(string_to_array(photo.storage_path,'/')) then raise exception 'Invalid cleanup path' using errcode='22023';end if;
  insert into public.jobs(post_id,kind,priority,status,payload) values(null,'media_cleanup',200,'queued',jsonb_build_object('owner_id',auth.uid(),'deleted_post_id',post.id,'paths',jsonb_build_array(photo.storage_path,regexp_replace(photo.storage_path,'[.]jpg$','.feed.jpg')),'exact',true,'removed_media_id',photo.id,'mask_paths',case when not photo.not_eaten and photo.position=(select min(position) from public.post_media where post_id=post.id and kind='photo' and not not_eaten) then coalesce((select jsonb_agg(distinct mask_path) from public.post_items where post_id=post.id and mask_path like prefix||'masks/%'),'[]'::jsonb) else '[]'::jsonb end)) returning id into cleanup_id;
  delete from public.post_media where id=photo.id;
  insert into public.jobs(post_id,kind,priority,status,payload) values(post.id,'recompute',100,'queued',jsonb_build_object('reason','media_removed','media_position',photo.position,'food_photo_removed',not photo.not_eaten,'removed_media_id',photo.id)) returning id into rebuild_id;
  update public.jobs set payload=payload||jsonb_build_object('rebuild_job_id',rebuild_id) where id=cleanup_id;
 else
  update public.post_comments set reverted_at=now() where id=p_id and post_id=post.id and author='user' and reverted_at is null;
  if not found then return false;end if;
  insert into public.jobs(post_id,kind,priority,status,payload) values(post.id,'recompute',100,'queued',jsonb_build_object('reason','correction_reverted','comment_id',p_id));
 end if;
 update public.posts set status='processing',fail_reason=null where id=post.id;
 return true;
end $$;

-- Older workers must fail before claiming snapshot-contract work.
create or replace function public.claim_owned_job(p_reader_format integer,p_now timestamptz default now()) returns public.jobs
language plpgsql security definer set search_path=public,pg_temp as $$
begin
 if p_reader_format is distinct from 4 then raise exception 'Leftovers-snapshot worker required' using errcode='22023';end if;
 return public.claim_post_job(p_now,true);
end $$;
notify pgrst,'reload schema';
commit;
