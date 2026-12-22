-- #1592 rollback: owner places, post_locations.place_id, and pre-0196 map RPCs.
begin;
set local lock_timeout = '1s';
set local statement_timeout = '30s';

drop trigger if exists post_locations_place on public.post_locations;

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

-- Restore map_my_places from 0186_meal_group_map.sql (last version before 0196).
create or replace function public.map_my_places() returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare uid uuid := auth.uid(); result jsonb;
begin
 if uid is null then raise exception 'Sign in required' using errcode = '42501'; end if;
 with raw as (
  select p.id, p.user_id, p.caption, p.eaten_at, l.lat, l.lng,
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
  select r.id, r.user_id, r.caption, r.eaten_at, r.lat, r.lng,
    public.map_area_id(rl.lat, rl.lng) as area_id, r.meal_key, r.kcal
  from raw r join public.post_locations rl on rl.post_id = r.meal_key
 ), grouped as (
  select g.area_id, count(distinct g.meal_key)::integer as meal_count,
    min(g.lat) as sample_lat, min(g.lng) as sample_lng, max(g.eaten_at) as newest
  from located g group by g.area_id
 )
 select jsonb_build_object(
  'places', coalesce((
   select jsonb_agg(jsonb_build_object(
    'id', gr.area_id, 'lat', c.lat, 'lng', c.lng, 'count', gr.meal_count,
    'meals', (
     select jsonb_agg(jsonb_build_object('id', p.id, 'caption', p.caption, 'eaten_at', p.eaten_at,
       'kcal', (select sum(g2.kcal) from located g2 where g2.meal_key = p.id))
      order by p.eaten_at desc, p.id desc)
     from located p where p.area_id = gr.area_id and p.id = p.meal_key
    )
   ) order by gr.newest desc, gr.area_id)
   from grouped gr cross join lateral public.map_area_center(gr.sample_lat, gr.sample_lng) c
  ), '[]'::jsonb),
  'noLocation', (
   select count(*)::integer from public.posts p
   where p.user_id = uid and p.deleted_at is null and p.status = 'ready'
     and not exists (select 1 from public.post_locations l where l.post_id = p.id)
  )
 ) into result;
 return result;
end $$;

alter table public.post_locations drop column if exists place_id;
drop table if exists public.owner_places cascade;

drop function if exists public.rename_place(uuid, text);
drop function if exists public.unlink_meal_place(uuid);
drop function if exists public.move_meal_to_place(uuid, uuid);
drop function if exists public.save_meal_place(uuid, text, double precision, double precision, real);
drop function if exists public.link_nearby_meals_to_place(uuid, double precision, double precision);
drop function if exists public.owned_meal(uuid);
drop function if exists public.meal_place(uuid);
drop function if exists public.my_places();
drop function if exists public.place_meal_count(uuid);
drop function if exists public.post_location_place();
drop function if exists public.same_place(double precision, double precision, double precision, double precision);
drop function if exists public.place_distance_m(double precision, double precision, double precision, double precision);

notify pgrst, 'reload schema';
commit;