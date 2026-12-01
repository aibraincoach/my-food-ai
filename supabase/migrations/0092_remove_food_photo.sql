-- #1484; independent of the held nutrition chain. 0090/91 are reserved for #1491.
begin;
do $$ begin
 if md5((select prosrc from pg_proc where oid='public.owner_remove_post_data(text,uuid,text[])'::regprocedure))<>'b1c54dc69e6edfbf9db7b4de75f117d0' then raise exception 'Removal function changed; review migration again';end if;
 if to_regprocedure('public.persist_removed_rebuild(uuid,uuid,uuid[],uuid[],uuid[],jsonb,jsonb)') is not null then raise exception '0084 structured overload requires a reviewed removal-wrapper amendment';end if;
end $$;
alter table public.posts add column removal_analysis_base jsonb;

create or replace function public.owner_remove_post_data(p_action text,p_id uuid,p_paths text[] default '{}') returns boolean
language plpgsql security definer set search_path=public,pg_temp as $$
declare post public.posts; photo public.post_media; comment public.post_comments; prefix text;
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
  insert into public.jobs(post_id,kind,priority,status,payload) values(null,'media_cleanup',200,'queued',jsonb_build_object('owner_id',auth.uid(),'deleted_post_id',post.id,'paths',jsonb_build_array(photo.storage_path,regexp_replace(photo.storage_path,'[.]jpg$','.feed.jpg')),'exact',true,'removed_media_id',photo.id,'mask_paths',case when not photo.not_eaten and photo.position=(select min(position) from public.post_media where post_id=post.id and kind='photo' and not not_eaten) then coalesce((select jsonb_agg(distinct mask_path) from public.post_items where post_id=post.id and mask_path like prefix||'masks/%'),'[]'::jsonb) else '[]'::jsonb end));
  delete from public.post_media where id=photo.id;
  insert into public.jobs(post_id,kind,priority,status,payload) values(post.id,'recompute',100,'queued',jsonb_build_object('reason','media_removed','media_position',photo.position,'food_photo_removed',not photo.not_eaten));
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
  if not exists(select 1 from public.jobs where id=p_job_id and post_id=p_post_id and status='running' and kind='recompute' and payload->>'food_photo_removed'='true') then raise exception 'New food analysis requires food removal' using errcode='42501';end if;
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
notify pgrst,'reload schema';
commit;
