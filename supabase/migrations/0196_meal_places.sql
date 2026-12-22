-- #1592 Round 56: owner-named places. No external geocoding. meal_prior_candidates is
-- unchanged (PLAN-1592); the 150 m rule for places lives only in same_place below.
begin;
set local lock_timeout = '1s';
set local statement_timeout = '30s';

create function public.place_distance_m(a_lat double precision, a_lng double precision, b_lat double precision, b_lng double precision)
returns double precision language sql immutable parallel safe set search_path = pg_catalog as $$
  select 6371000 * 2 * asin(sqrt(least(1.0, power(sin(radians(b_lat - a_lat) / 2), 2)
    + cos(radians(a_lat)) * cos(radians(b_lat)) * power(sin(radians(b_lng - a_lng) / 2), 2))))
$$;

create function public.same_place(a_lat double precision, a_lng double precision, b_lat double precision, b_lng double precision)
returns boolean language sql immutable parallel safe set search_path = public, pg_catalog as $$
  select public.place_distance_m(a_lat, a_lng, b_lat, b_lng) <= 150
$$;

create table public.owner_places(
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 40 and name = btrim(name)),
  lat double precision not null check (lat between -90 and 90),
  lng double precision not null check (lng between -180 and 180),
  accuracy_m real check (accuracy_m >= 0),
  created_at timestamptz not null default now());
create index owner_places_user_idx on public.owner_places(user_id);
alter table public.owner_places enable row level security;
create policy owner_places_owner_select on public.owner_places for select using (user_id = auth.uid());
revoke insert, update, delete, truncate on public.owner_places from public, anon, authenticated;

alter table public.post_locations add column if not exists place_id uuid references public.owner_places(id) on delete set null;
create index if not exists post_locations_place_idx on public.post_locations(place_id) where place_id is not null;

create function public.post_location_place() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if new.place_id is null then
    select p.id into new.place_id from public.owner_places p
      join public.posts o on o.id = new.post_id and o.user_id = p.user_id
      where public.same_place(p.lat, p.lng, new.lat, new.lng)
      order by public.place_distance_m(p.lat, p.lng, new.lat, new.lng), p.created_at limit 1;
  end if;
  return new;
end $$;
drop trigger if exists post_locations_place on public.post_locations;
create trigger post_locations_place before insert on public.post_locations
  for each row execute function public.post_location_place();

-- Count meals linked to this saved place (place_id), not distance from the pin.
create function public.place_meal_count(p_place uuid) returns integer
language sql stable security definer set search_path = public, pg_temp as $$
  select count(*)::integer from public.post_locations l
    join public.posts m on m.id = l.post_id and m.deleted_at is null and m.status = 'ready'
    join public.owner_places p on p.id = l.place_id and p.user_id = auth.uid()
  where l.place_id = p_place
$$;

create function public.my_places() returns table(id uuid, name text, meal_count integer)
language sql stable security definer set search_path = public, pg_temp as $$
  select p.id, p.name, public.place_meal_count(p.id) from public.owner_places p
  where p.user_id = auth.uid() order by 3 desc, p.name
$$;

create function public.meal_place(p_post uuid)
returns table(place_id uuid, name text, meal_count integer, has_location boolean)
language sql stable security definer set search_path = public, pg_temp as $$
  select p.id, p.name,
    case when p.id is null then null else public.place_meal_count(p.id) end,
    l.post_id is not null
  from public.posts m
  left join public.post_locations l on l.post_id = m.id
  left join public.owner_places p on p.id = l.place_id
  where m.id = p_post and m.user_id = auth.uid() and m.deleted_at is null
$$;

create function public.owned_meal(p_post uuid) returns void
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if not exists (select 1 from public.posts where id = p_post and user_id = auth.uid() and deleted_at is null) then
    raise exception 'Meal not found' using errcode = 'P0002';
  end if;
end $$;

create function public.link_nearby_meals_to_place(p_place uuid, p_lat double precision, p_lng double precision) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  update public.post_locations tgt set place_id = p_place
  from public.posts m
  where tgt.post_id = m.id and m.user_id = auth.uid() and m.deleted_at is null
    and tgt.place_id is null
    and public.same_place(tgt.lat, tgt.lng, p_lat, p_lng);
end $$;

create function public.save_meal_place(p_post uuid, p_name text, p_lat double precision default null, p_lng double precision default null, p_accuracy_m real default null)
returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare v_place uuid; v_lat double precision := p_lat; v_lng double precision := p_lng; v_accuracy real := p_accuracy_m;
begin
  perform public.owned_meal(p_post);
  if (p_lat is null) <> (p_lng is null) then raise exception 'Point needs both coordinates' using errcode = '22023'; end if;
  if p_lat is null then
    select lat, lng, accuracy_m into v_lat, v_lng, v_accuracy from public.post_locations where post_id = p_post;
    if not found then raise exception 'Meal has no point' using errcode = '22023'; end if;
  end if;
  insert into public.owner_places(user_id, name, lat, lng, accuracy_m)
    values (auth.uid(), btrim(p_name), v_lat, v_lng, v_accuracy) returning id into v_place;
  insert into public.post_locations(post_id, lat, lng, accuracy_m, place_id)
    values (p_post, v_lat, v_lng, v_accuracy, v_place)
    on conflict (post_id) do update set lat = excluded.lat, lng = excluded.lng, accuracy_m = excluded.accuracy_m, place_id = excluded.place_id;
  perform public.link_nearby_meals_to_place(v_place, v_lat, v_lng);
  if p_lat is not null then
    update public.posts set show_on_map = false where id = p_post;
  end if;
  return v_place;
end $$;

create function public.move_meal_to_place(p_post uuid, p_place uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform public.owned_meal(p_post);
  insert into public.post_locations(post_id, lat, lng, accuracy_m, place_id)
    select p_post, p.lat, p.lng, p.accuracy_m, p.id from public.owner_places p
    where p.id = p_place and p.user_id = auth.uid()
    on conflict (post_id) do update set lat = excluded.lat, lng = excluded.lng, accuracy_m = excluded.accuracy_m, place_id = excluded.place_id;
  if not found then raise exception 'Place not found' using errcode = 'P0002'; end if;
  update public.posts set show_on_map = false where id = p_post;
end $$;

create function public.unlink_meal_place(p_post uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform public.owned_meal(p_post);
  update public.post_locations set place_id = null where post_id = p_post;
end $$;

create function public.rename_place(p_place uuid, p_name text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  update public.owner_places set name = btrim(p_name) where id = p_place and user_id = auth.uid();
  if not found then raise exception 'Place not found' using errcode = 'P0002'; end if;
end $$;

-- Owner map: include saved place names; unnamed clusters stay unnamed (Round 78).
create or replace function public.map_my_places() returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare uid uuid := auth.uid(); result jsonb;
begin
 if uid is null then raise exception 'Sign in required' using errcode = '42501'; end if;
 with raw as (
  select p.id, p.user_id, p.caption, p.eaten_at, l.lat, l.lng, l.place_id,
    coalesce((select m2.post_id from public.meal_group_posts g
      join public.meal_group_posts m2 on m2.group_id = g.group_id
      join public.posts p2 on p2.id = m2.post_id and p2.deleted_at is null and p2.status = 'ready'
      where g.post_id = p.id order by m2.position, m2.post_id limit 1), p.id) as meal_key,
    (select sum(n.calories) from public.current_post_items i
      join public.item_nutrition n on n.post_item_id = i.id where i.post_id = p.id) as kcal
  from public.posts p
  join public.post_locations l on l.post_id = p.id
  where p.user_id = uid and p.deleted_at is null and p.status = 'ready'
 ), located as (
  select r.id, r.user_id, r.caption, r.eaten_at, r.lat, r.lng, r.place_id, op.name as place_name,
    coalesce(rl.place_id::text, public.map_area_id(rl.lat, rl.lng)) as cluster_id,
    public.map_area_id(rl.lat, rl.lng) as area_id, r.meal_key, r.kcal
  from raw r
  join public.post_locations rl on rl.post_id = r.meal_key
  left join public.owner_places op on op.id = r.place_id and op.user_id = uid
 ), grouped as (
  select g.cluster_id, max(g.place_name) as place_name,
    count(distinct g.meal_key)::integer as meal_count,
    min(g.lat) as sample_lat, min(g.lng) as sample_lng, max(g.eaten_at) as newest
  from located g group by g.cluster_id
 )
 select jsonb_build_object(
  'places', coalesce((
   select jsonb_agg(jsonb_build_object(
    'id', gr.cluster_id,
    'lat', c.lat, 'lng', c.lng, 'count', gr.meal_count,
    'name', gr.place_name,
    'meals', coalesce((
     select jsonb_agg(jsonb_build_object(
      'id', p.id, 'caption', p.caption, 'eaten_at', p.eaten_at,
      'kcal', (select sum(g2.kcal) from located g2 where g2.meal_key = p.id)
     ) order by p.eaten_at desc, p.id desc)
     from located p where p.cluster_id = gr.cluster_id and p.id = p.meal_key
    ), '[]'::jsonb)
   ) order by gr.newest desc, gr.cluster_id)
   from grouped gr
   cross join lateral public.map_area_center(gr.sample_lat, gr.sample_lng) c
  ), '[]'::jsonb),
  'noLocation', (
   select count(*)::integer from public.posts p
   where p.user_id = uid and p.deleted_at is null and p.status = 'ready'
     and not exists (select 1 from public.post_locations l where l.post_id = p.id)
  )
 ) into result;
 return result;
end $$;

-- Map 2 (#1592): hide public-map pins for meals posted within same_place of any of the
-- poster's saved places (PLAN-1592 / 0173 clause at map_public_areas eligible filter).
create or replace function public.map_public_areas(
  p_min_lat double precision, p_min_lng double precision,
  p_max_lat double precision, p_max_lng double precision
) returns table(area_id text, center_lat double precision, center_lng double precision,
  meal_count integer, meal_ids uuid[])
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
 if p_min_lat is null or p_min_lng is null or p_max_lat is null or p_max_lng is null
  or p_min_lat < -90 or p_max_lat > 90 or p_min_lng < -180 or p_max_lng > 180
  or p_min_lat >= p_max_lat or p_min_lng >= p_max_lng
  or p_max_lat - p_min_lat > 20 or p_max_lng - p_min_lng > 20 then
  raise exception 'Invalid map bounds' using errcode = '22023';
 end if;
 return query
 with eligible as (
  select p.id, p.user_id, p.eaten_at, l.lat, l.lng,
    public.map_area_id(l.lat, l.lng) as area_id
  from public.posts p
  join public.post_locations l on l.post_id = p.id
  where p.visibility = 'everyone' and p.status = 'ready' and p.deleted_at is null
    and p.eaten_at <= now() + interval '5 minutes'
    and p.show_on_map
    and public.photo_screen_allows(p.id, null)
    and l.lat between p_min_lat - 0.01 and p_max_lat + 0.01
    and l.lng between p_min_lng - 0.01 and p_max_lng + 0.01
    and not exists (
      select 1 from public.owner_places op
      where op.user_id = p.user_id
        and public.same_place(op.lat, op.lng, l.lat, l.lng))
 ), grouped as (
  select e.area_id, count(*)::integer as meal_count,
    count(distinct e.user_id)::integer as people_count,
    min(e.lat) as sample_lat, min(e.lng) as sample_lng,
    array_agg(e.id order by e.eaten_at desc, e.id desc) as ids
  from eligible e
  group by e.area_id
  having count(distinct e.user_id) >= 2
 )
 select g.area_id, c.lat, c.lng, g.meal_count, g.ids
 from grouped g
 cross join lateral public.map_area_center(g.sample_lat, g.sample_lng) c
 where c.lat between p_min_lat and p_max_lat and c.lng between p_min_lng and p_max_lng
 order by g.meal_count desc, g.area_id
 limit 200;
end $$;

revoke all on function public.place_distance_m(double precision,double precision,double precision,double precision),
  public.same_place(double precision,double precision,double precision,double precision),
  public.post_location_place() from public, anon;
revoke all on function public.owned_meal(uuid), public.post_location_place() from authenticated;
revoke all on function public.place_meal_count(uuid), public.my_places(), public.meal_place(uuid),
  public.save_meal_place(uuid,text,double precision,double precision,real),
  public.move_meal_to_place(uuid,uuid), public.unlink_meal_place(uuid), public.rename_place(uuid,text),
  public.link_nearby_meals_to_place(uuid,double precision,double precision) from public, anon;
grant execute on function public.my_places(), public.meal_place(uuid), public.place_meal_count(uuid),
  public.save_meal_place(uuid,text,double precision,double precision,real),
  public.move_meal_to_place(uuid,uuid), public.unlink_meal_place(uuid), public.rename_place(uuid,text) to authenticated;

notify pgrst, 'reload schema';
commit;