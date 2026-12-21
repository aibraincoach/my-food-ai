-- #1810 Part 2: deleting one photo of a grouped meal deletes the whole group,
-- and restoring brings every photo back, still grouped. The group record stays
-- while the photos are deleted, so a restore returns the same meal.
begin;
set local lock_timeout='1s';
set local statement_timeout='5s';

create or replace function public.delete_post(p_post_id uuid,p_paths text[]) returns boolean
language plpgsql security definer set search_path=public,pg_temp as $$
declare gid uuid; member record; removed boolean:=false; paths text[]; prefix text; photo_path text;
begin
 if auth.uid() is null then return false; end if;
 select group_id into gid from public.meal_group_posts where post_id=p_post_id and user_id=auth.uid();
 if gid is null then
  if not public.owner_remove_post_data('delete',p_post_id,p_paths) then return false; end if;
  if cardinality(p_paths) > 0 then
   insert into public.jobs(post_id,kind,priority,status,payload)
    values (null,'media_cleanup',200,'queued',jsonb_build_object('owner_id',auth.uid(),'deleted_post_id',p_post_id,'paths',to_jsonb(p_paths),'exact',true));
  end if;
  return true;
 end if;
 perform 1 from public.meal_groups where id=gid and user_id=auth.uid() for update;
 if not found then return false; end if;
 for member in
  select gp.post_id from public.meal_group_posts gp join public.posts p on p.id=gp.post_id
  where gp.group_id=gid and gp.user_id=auth.uid() and p.deleted_at is null
  order by gp.position
 loop
  paths := case when member.post_id=p_post_id then p_paths else array[]::text[] end;
  if cardinality(paths) < 1 then
   select coalesce(array_agg(m.storage_path order by m.position,m.id), array[]::text[])
    into paths from public.post_media m where m.post_id=member.post_id and m.kind='photo';
  end if;
  if not public.owner_remove_post_data('delete',member.post_id,paths) then continue; end if;
  removed := true;
  if cardinality(paths) < 1 then continue; end if;
  prefix := auth.uid()::text||'/'||member.post_id::text||'/';
  if exists(select 1 from unnest(paths) path where path is null or left(path,length(prefix))<>prefix or '..'=any(string_to_array(path,'/'))) then
   raise exception 'Invalid cleanup path' using errcode='22023';
  end if;
  foreach photo_path in array paths loop
   insert into public.jobs(post_id,kind,priority,status,payload)
    values (null,'media_cleanup',200,'queued',jsonb_build_object('owner_id',auth.uid(),'deleted_post_id',member.post_id,'paths',jsonb_build_array(photo_path,regexp_replace(photo_path,'[.]jpg$','.feed.jpg')),'exact',true));
  end loop;
 end loop;
 return removed;
end $$;
revoke all on function public.delete_post(uuid,text[]) from public,anon;
grant execute on function public.delete_post(uuid,text[]) to authenticated;

create or replace function public.restore_post(p_post_id uuid) returns boolean
language plpgsql security definer set search_path=public,pg_temp as $$
declare gid uuid; changed int:=0;
begin
 if auth.uid() is null then return false; end if;
 select group_id into gid from public.meal_group_posts where post_id=p_post_id and user_id=auth.uid();
 if gid is null then
  update public.posts set deleted_at=null where id=p_post_id and user_id=auth.uid() and deleted_at>now()-interval '30 days';
  return found;
 end if;
 perform 1 from public.meal_groups where id=gid and user_id=auth.uid() for update;
 if not found then return false; end if;
 update public.posts set deleted_at=null
  where user_id=auth.uid() and deleted_at>now()-interval '30 days'
   and id in (select post_id from public.meal_group_posts where group_id=gid and user_id=auth.uid());
 get diagnostics changed=row_count;
 return changed>0;
end $$;
revoke all on function public.restore_post(uuid) from public,anon;
grant execute on function public.restore_post(uuid) to authenticated;

notify pgrst,'reload schema';
commit;
