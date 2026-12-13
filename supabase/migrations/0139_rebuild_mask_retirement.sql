-- Track only rebuild jobs, while their source rows still belong to the meal.
create function public.capture_rebuild_masks() returns trigger
language plpgsql security definer set search_path=public,pg_temp as $$
declare meal public.posts; old_paths jsonb;
begin
 if new.post_id is null or new.kind not in ('recompute','correct') then return new; end if;
 select * into meal from public.posts where id=new.post_id;
 if not found then return new; end if;
 if not coalesce(
   (new.kind='recompute' and (new.payload->>'food_photo_removed'='true'
     or (new.payload->>'media_unmarked'='true' and meal.removal_analysis_base is not null)))
   or (new.kind='correct' and new.payload->>'photo_added'='true' and meal.removal_analysis_base is not null),
   false
 ) then return new; end if;
 select coalesce(jsonb_agg(path order by path),'[]') into old_paths
 from (
   select mask_path as path from public.current_post_items where post_id=meal.id
   union
   select item->>'mask_path' from jsonb_array_elements(
     case when jsonb_typeof(meal.removal_analysis_base->'rows')='array'
          then meal.removal_analysis_base->'rows' else '[]' end) as retained(item)
 ) as previous
 where path ~ ('^'||meal.user_id::text||'/'||meal.id::text||'/masks/([0-9a-f-]{36}/){0,2}[0-9]+[.]png$');
 new.payload:=new.payload||jsonb_build_object('rebuild_mask_paths',old_paths);
 return new;
end $$;

create trigger capture_rebuild_masks before insert on public.jobs
for each row execute function public.capture_rebuild_masks();

create function public.schedule_rebuild_mask_retirement() returns trigger
language plpgsql security definer set search_path=public,pg_temp as $$
declare owner_id uuid; cleanup jsonb;
begin
 if old.status<>'running' or new.post_id is null
   or jsonb_typeof(new.payload->'rebuild_mask_paths') is distinct from 'array' then return new; end if;
 if new.status='finished' and
   ((new.kind='recompute' and new.payload->>'removal_rebuilt'='true')
    or (new.kind='correct' and new.payload->>'correction_applied'='true')) then
   if jsonb_array_length(new.payload->'rebuild_mask_paths')=0 then return new; end if;
   cleanup:=jsonb_build_object('retire_mask_paths',new.payload->'rebuild_mask_paths');
 elsif new.status='error' then
   cleanup:=jsonb_build_object('failed_mask_job_id',new.id);
 else return new;
 end if;
 select user_id into owner_id from public.posts where id=new.post_id;
 if not found then return new; end if;
 insert into public.jobs(post_id,kind,status,priority,payload)
 values(null,'media_cleanup','queued',200,cleanup||jsonb_build_object('owner_id',owner_id,'deleted_post_id',new.post_id));
 return new;
end $$;

create trigger schedule_rebuild_mask_retirement after update of status on public.jobs
for each row execute function public.schedule_rebuild_mask_retirement();

create function public.referenced_rebuild_masks(p_paths text[]) returns text[]
language sql stable security definer set search_path=public,pg_temp as $$
 select coalesce(array_agg(path order by path),'{}') from (
   select mask_path as path from public.post_items where mask_path=any(p_paths)
   union
   select item->>'mask_path' from public.posts p
   cross join lateral jsonb_array_elements(
     case when jsonb_typeof(p.removal_analysis_base->'rows')='array'
          then p.removal_analysis_base->'rows' else '[]' end) as retained(item)
   where item->>'mask_path'=any(p_paths)
 ) as retained_paths;
$$;
revoke all on function public.capture_rebuild_masks(),public.schedule_rebuild_mask_retirement(),public.referenced_rebuild_masks(text[]) from public,anon,authenticated;
grant execute on function public.referenced_rebuild_masks(text[]) to service_role;
