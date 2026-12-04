-- #1484; independent of the held nutrition chain. 0090/91 are reserved for #1491.
begin;
do $$ begin
 if md5((select prosrc from pg_proc where oid='public.owner_remove_post_data(text,uuid,text[])'::regprocedure))<>'b1c54dc69e6edfbf9db7b4de75f117d0' then raise exception 'Removal function changed; review migration again';end if;
 if to_regprocedure('public.persist_removed_rebuild(uuid,uuid,uuid[],uuid[],uuid[],jsonb,text)') is null or to_regprocedure('public.persist_photo_correction(uuid,uuid,uuid[],jsonb,text,jsonb)') is null then raise exception 'Food removal requires both existing text persistence functions';end if;
end $$;
alter table public.posts add column removal_analysis_base jsonb;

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

create function public.persist_food_removal_rebuild(p_post_id uuid,p_job_id uuid,p_expected uuid[],p_comments uuid[],p_photos uuid[],p_items jsonb,p_reply text,p_base jsonb default null) returns boolean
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

-- Known photo-add transitions refresh a base only when one already exists.
create function public.persist_food_photo_correction(p_post_id uuid,p_job_id uuid,p_expected uuid[],p_items jsonb,p_reply text,p_base jsonb,p_comments uuid[],p_photos uuid[]) returns boolean
language plpgsql security definer set search_path=public,pg_temp as $$
declare stored jsonb; job public.jobs; actual uuid[]; proposed uuid[]; changed boolean; row jsonb; fresh uuid; assigned uuid[]:='{}';
begin
 select removal_analysis_base into stored from public.posts where id=p_post_id for update;
 if not found or stored is null or not public.post_work_matches(p_post_id,p_job_id) then raise exception 'Food addition no longer owns meal or base' using errcode='PT409';end if;
 select * into job from public.jobs where id=p_job_id and post_id=p_post_id and status='running' and kind='correct';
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
 changed:=public.persist_photo_correction(p_post_id,p_job_id,p_expected,p_items,p_reply,null::jsonb);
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
revoke all on function public.persist_food_photo_correction(uuid,uuid,uuid[],jsonb,text,jsonb,uuid[],uuid[]) from public,anon,authenticated;
grant execute on function public.persist_food_photo_correction(uuid,uuid,uuid[],jsonb,text,jsonb,uuid[],uuid[]) to service_role;
notify pgrst,'reload schema';
commit;
