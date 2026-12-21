-- #1810 Part 2: changing visibility on a grouped meal changes every photo in
-- it, all or none (atomic). A single post keeps the same behavior.
begin;
set local lock_timeout='1s';
set local statement_timeout='5s';

create or replace function public.set_meal_visibility(p_post_id uuid,p_visibility text) returns jsonb
language plpgsql security definer set search_path=public,pg_temp as $$
declare uid uuid:=auth.uid(); gid uuid; total int; changed int;
begin
 if uid is null then raise exception 'Sign in required' using errcode='42501'; end if;
 if p_post_id is null or p_visibility is null or p_visibility not in ('only_me','followers','everyone') then
  raise exception 'Invalid visibility' using errcode='22023';
 end if;
 select group_id into gid from public.meal_group_posts where post_id=p_post_id and user_id=uid;
 if gid is null then
  perform 1 from public.posts where id=p_post_id and user_id=uid and deleted_at is null for update;
  if not found then raise exception 'Meal unavailable' using errcode='42501'; end if;
  update public.posts set visibility=p_visibility where id=p_post_id and user_id=uid;
  return jsonb_build_object('id',p_post_id,'visibility',p_visibility,'updated',1);
 end if;
 -- Lock the parent group first, then every member in a stable order (no deadlock
 -- with join/remove/delete and no member joining with the old audience).
 perform 1 from public.meal_groups where id=gid and user_id=uid for update;
 if not found then raise exception 'Meal unavailable' using errcode='42501'; end if;
 perform 1 from public.posts p join public.meal_group_posts gp on gp.post_id=p.id
  where gp.group_id=gid and p.user_id=uid order by p.id for update of p;
 if not exists(select 1 from public.posts where id=p_post_id and user_id=uid and deleted_at is null) then
  raise exception 'Meal unavailable' using errcode='42501';
 end if;
 select count(*) into total from public.meal_group_posts gp join public.posts p on p.id=gp.post_id
  where gp.group_id=gid and p.user_id=uid and p.deleted_at is null;
 if total<2 then raise exception 'Meal unavailable' using errcode='42501'; end if;
 update public.posts p set visibility=p_visibility
  from public.meal_group_posts gp
  where gp.group_id=gid and p.id=gp.post_id and p.user_id=uid and p.deleted_at is null;
 get diagnostics changed=row_count;
 if changed<>total then raise exception 'Meal unavailable' using errcode='42501'; end if;
 return jsonb_build_object('id',p_post_id,'visibility',p_visibility,'updated',changed);
end $$;
revoke all on function public.set_meal_visibility(uuid,text) from public,anon,authenticated;
grant execute on function public.set_meal_visibility(uuid,text) to authenticated;

-- #1810 Part 2: Edit time moves every group photo by the same amount atomically,
-- validates every shifted time, and refuses a change that spans two local days.
create or replace function public.shift_meal_eaten_at(p_post_id uuid,p_eaten_at timestamptz,p_time_zone text) returns jsonb
language plpgsql security definer set search_path=public,pg_temp as $$
declare uid uuid:=auth.uid(); gid uuid; old_at timestamptz; delta interval; bad int; changed int; total int;
 max_future timestamptz:=clock_timestamp()+interval '5 minutes'; min_past timestamptz:=clock_timestamp()-interval '2 years';
begin
 if uid is null then raise exception 'Sign in required' using errcode='42501'; end if;
 if p_post_id is null or p_eaten_at is null or p_time_zone is null
  or not exists(select 1 from pg_timezone_names where name=p_time_zone)
  or p_eaten_at>max_future or p_eaten_at<min_past then
  raise exception 'Invalid time' using errcode='22023';
 end if;
 select group_id into gid from public.meal_group_posts where post_id=p_post_id and user_id=uid;
 if gid is null then
  perform 1 from public.posts where id=p_post_id and user_id=uid and deleted_at is null for update;
  if not found then raise exception 'Meal unavailable' using errcode='42501'; end if;
  select eaten_at into old_at from public.posts where id=p_post_id;
  update public.posts set eaten_at=p_eaten_at where id=p_post_id and user_id=uid;
  return jsonb_build_object('id',p_post_id,'eaten_at',p_eaten_at,'updated',1);
 end if;
 -- Lock the parent group first, then every member in a stable order.
 perform 1 from public.meal_groups where id=gid and user_id=uid for update;
 if not found then raise exception 'Meal unavailable' using errcode='42501'; end if;
 perform 1 from public.posts p join public.meal_group_posts gp on gp.post_id=p.id
  where gp.group_id=gid and p.user_id=uid order by p.id for update of p;
 if not exists(select 1 from public.posts where id=p_post_id and user_id=uid and deleted_at is null) then
  raise exception 'Meal unavailable' using errcode='42501';
 end if;
 select count(*) into total from public.meal_group_posts gp join public.posts p on p.id=gp.post_id
  where gp.group_id=gid and p.user_id=uid and p.deleted_at is null;
 if total<2 then raise exception 'Meal unavailable' using errcode='42501'; end if;
 -- The meal page shows the group's first photo time for every member, so the
 -- requested time is a new first-photo time; shift the whole group from there.
 select p2.eaten_at into old_at from public.meal_group_posts gp join public.posts p2 on p2.id=gp.post_id
  where gp.group_id=gid and p2.user_id=uid and p2.deleted_at is null order by gp.position,gp.post_id limit 1;
 if old_at is null then raise exception 'Meal unavailable' using errcode='42501'; end if;
 delta:=p_eaten_at-old_at;
 select count(*) into bad from public.posts p join public.meal_group_posts gp on gp.post_id=p.id
  where gp.group_id=gid and p.user_id=uid and p.deleted_at is null
   and ((p.eaten_at+delta)>max_future or (p.eaten_at+delta)<min_past);
 if bad>0 then raise exception 'Invalid time' using errcode='22023'; end if;
 select count(distinct ((p.eaten_at+delta) at time zone p_time_zone)::date) into bad
  from public.posts p join public.meal_group_posts gp on gp.post_id=p.id
  where gp.group_id=gid and p.user_id=uid and p.deleted_at is null;
 if bad<>1 then raise exception 'Invalid time' using errcode='22023'; end if;
 update public.posts p set eaten_at=p.eaten_at+delta
  from public.meal_group_posts gp
  where gp.group_id=gid and p.id=gp.post_id and p.user_id=uid and p.deleted_at is null;
 get diagnostics changed=row_count;
 if changed<>total then raise exception 'Meal unavailable' using errcode='42501'; end if;
 return jsonb_build_object('id',p_post_id,'eaten_at',p_eaten_at,'updated',changed);
end $$;
revoke all on function public.shift_meal_eaten_at(uuid,timestamptz,text) from public,anon,authenticated;
grant execute on function public.shift_meal_eaten_at(uuid,timestamptz,text) to authenticated;

notify pgrst,'reload schema';

commit;
