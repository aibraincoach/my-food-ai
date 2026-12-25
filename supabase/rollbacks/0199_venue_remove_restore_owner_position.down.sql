-- Rollback 0199: restore 0197 unlink/move behaviour (drops owner snapshot columns).
begin;
set local lock_timeout = '1s';
set local statement_timeout = '30s';

create or replace function public.move_meal_to_venue_for(p_post uuid, p_user uuid, p_venue text, p_from_lat double precision default null, p_from_lng double precision default null)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare v public.venues; prev_lat double precision; prev_lng double precision; from_lat double precision; from_lng double precision; dist real;
begin
  if coalesce((auth.jwt()->>'is_anonymous')::boolean, false) then raise exception 'Sign in required' using errcode = '42501'; end if;
  if p_user is null or not exists (select 1 from public.posts where id = p_post and user_id = p_user and deleted_at is null) then
    raise exception 'Meal not found' using errcode = 'P0002';
  end if;
  if p_venue is null then raise exception 'Venue is required' using errcode = '22023'; end if;
  select * into v from public.venues where id = p_venue and not closed;
  if not found then raise exception 'Venue not found' using errcode = 'P0002'; end if;
  if (p_from_lat is null) <> (p_from_lng is null) then raise exception 'Point needs both coordinates' using errcode = '22023'; end if;
  if (p_from_lat is not null and (not (p_from_lat between -90 and 90) or not (p_from_lng between -180 and 180))) then raise exception 'Point out of range' using errcode = '22023'; end if;
  select lat, lng into prev_lat, prev_lng from public.post_locations where post_id = p_post;
  from_lat := coalesce(p_from_lat, prev_lat);
  from_lng := coalesce(p_from_lng, prev_lng);
  if from_lat is not null and from_lng is not null then
    dist := public.place_distance_m(from_lat, from_lng, v.lat, v.lng)::real;
  end if;
  insert into public.post_locations(post_id, lat, lng, accuracy_m, place_id, place_distance_m)
    values (p_post, v.lat, v.lng, null, v.id, dist)
    on conflict (post_id) do update set lat = excluded.lat, lng = excluded.lng, accuracy_m = null,
      place_id = excluded.place_id, place_distance_m = excluded.place_distance_m;
  update public.posts set show_on_map = false where id = p_post;
end $$;

create or replace function public.unlink_meal_venue(p_post uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform public.owned_meal(p_post);
  update public.post_locations set place_id = null, place_distance_m = null where post_id = p_post;
end $$;

create or replace function public.move_area_meals_to_venue(p_area text, p_venue text, p_anchor uuid) returns integer
language plpgsql security definer set search_path = public, pg_temp as $$
declare v public.venues; n integer := 0;
begin
  if auth.uid() is null or coalesce((auth.jwt()->>'is_anonymous')::boolean, false) then raise exception 'Sign in required' using errcode = '42501'; end if;
  if p_area is null or p_area = '' then raise exception 'Area is required' using errcode = '22023'; end if;
  if p_anchor is null or not exists (
    select 1 from public.posts a join public.post_locations al on al.post_id = a.id
    where a.id = p_anchor and a.user_id = auth.uid() and a.deleted_at is null and a.status = 'ready'
      and al.place_id is null and public.map_area_id(al.lat, al.lng) = p_area
  ) then raise exception 'Meal not found' using errcode = 'P0002'; end if;
  select * into v from public.venues where id = p_venue and not closed;
  if not found then raise exception 'Venue not found' using errcode = 'P0002'; end if;
  with moved as (
    update public.post_locations l
      set lat = v.lat, lng = v.lng, accuracy_m = null, place_id = v.id,
          place_distance_m = public.place_distance_m(l.lat, l.lng, v.lat, v.lng)::real
      from public.posts m
      where l.post_id = m.id and m.user_id = auth.uid() and m.deleted_at is null and m.status = 'ready'
        and l.place_id is null and public.map_area_id(l.lat, l.lng) = p_area
      returning l.post_id
  )
  update public.posts set show_on_map = false where id in (select post_id from moved);
  get diagnostics n = row_count;
  return n;
end $$;

alter table public.post_locations
  drop column if exists owner_accuracy_m,
  drop column if exists owner_lng,
  drop column if exists owner_lat;

notify pgrst, 'reload schema';
commit;