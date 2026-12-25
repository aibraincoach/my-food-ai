-- #1592: when a meal gets a venue, keep its own coordinates; remove place restores them or deletes the row.
begin;
set local lock_timeout = '1s';
set local statement_timeout = '30s';

alter table public.post_locations
  add column if not exists owner_lat double precision,
  add column if not exists owner_lng double precision,
  add column if not exists owner_accuracy_m real;

create or replace function public.move_meal_to_venue_for(
  p_post uuid,
  p_user uuid,
  p_venue text,
  p_from_lat double precision default null,
  p_from_lng double precision default null
) returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v public.venues;
  prev record;
  from_lat double precision;
  from_lng double precision;
  dist real;
  snap_lat double precision;
  snap_lng double precision;
  snap_acc real;
begin
  if coalesce((auth.jwt()->>'is_anonymous')::boolean, false) then
    raise exception 'Sign in required' using errcode = '42501';
  end if;
  if p_user is null or not exists (
    select 1 from public.posts where id = p_post and user_id = p_user and deleted_at is null
  ) then
    raise exception 'Meal not found' using errcode = 'P0002';
  end if;
  if p_venue is null then raise exception 'Venue is required' using errcode = '22023'; end if;
  select * into v from public.venues where id = p_venue and not closed;
  if not found then raise exception 'Venue not found' using errcode = 'P0002'; end if;
  if (p_from_lat is null) <> (p_from_lng is null) then
    raise exception 'Point needs both coordinates' using errcode = '22023';
  end if;
  if p_from_lat is not null and (
    not (p_from_lat between -90 and 90) or not (p_from_lng between -180 and 180)
  ) then
    raise exception 'Point out of range' using errcode = '22023';
  end if;

  select l.lat, l.lng, l.accuracy_m, l.place_id, l.owner_lat, l.owner_lng, l.owner_accuracy_m
    into prev
    from public.post_locations l
    where l.post_id = p_post;

  from_lat := coalesce(p_from_lat, prev.lat);
  from_lng := coalesce(p_from_lng, prev.lng);
  if from_lat is not null and from_lng is not null then
    dist := public.place_distance_m(from_lat, from_lng, v.lat, v.lng)::real;
  end if;

  snap_lat := prev.owner_lat;
  snap_lng := prev.owner_lng;
  snap_acc := prev.owner_accuracy_m;
  if prev.place_id is null and snap_lat is null then
    if prev.lat is not null and prev.lng is not null then
      snap_lat := prev.lat;
      snap_lng := prev.lng;
      snap_acc := prev.accuracy_m;
    elsif p_from_lat is not null and p_from_lng is not null then
      snap_lat := p_from_lat;
      snap_lng := p_from_lng;
    end if;
  end if;

  insert into public.post_locations (
    post_id, lat, lng, accuracy_m, place_id, place_distance_m, owner_lat, owner_lng, owner_accuracy_m
  )
    values (p_post, v.lat, v.lng, null, v.id, dist, snap_lat, snap_lng, snap_acc)
    on conflict (post_id) do update set
      lat = excluded.lat,
      lng = excluded.lng,
      accuracy_m = null,
      place_id = excluded.place_id,
      place_distance_m = excluded.place_distance_m,
      owner_lat = coalesce(public.post_locations.owner_lat, excluded.owner_lat),
      owner_lng = coalesce(public.post_locations.owner_lng, excluded.owner_lng),
      owner_accuracy_m = coalesce(public.post_locations.owner_accuracy_m, excluded.owner_accuracy_m);

  update public.posts set show_on_map = false where id = p_post;
end $$;

create or replace function public.unlink_meal_venue(p_post uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare loc record;
begin
  perform public.owned_meal(p_post);
  select l.owner_lat, l.owner_lng, l.owner_accuracy_m into loc
    from public.post_locations l where l.post_id = p_post;
  if not found then return; end if;
  if loc.owner_lat is null and loc.owner_lng is null then
    delete from public.post_locations where post_id = p_post;
  else
    update public.post_locations set
      lat = loc.owner_lat,
      lng = loc.owner_lng,
      accuracy_m = loc.owner_accuracy_m,
      place_id = null,
      place_distance_m = null,
      owner_lat = null,
      owner_lng = null,
      owner_accuracy_m = null
    where post_id = p_post;
  end if;
end $$;

create or replace function public.move_area_meals_to_venue(p_area text, p_venue text, p_anchor uuid) returns integer
language plpgsql security definer set search_path = public, pg_temp as $$
declare v public.venues; n integer := 0;
begin
  if auth.uid() is null or coalesce((auth.jwt()->>'is_anonymous')::boolean, false) then
    raise exception 'Sign in required' using errcode = '42501';
  end if;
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
      set owner_lat = coalesce(l.owner_lat, l.lat),
          owner_lng = coalesce(l.owner_lng, l.lng),
          owner_accuracy_m = coalesce(l.owner_accuracy_m, l.accuracy_m),
          lat = v.lat,
          lng = v.lng,
          accuracy_m = null,
          place_id = v.id,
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

notify pgrst, 'reload schema';
commit;