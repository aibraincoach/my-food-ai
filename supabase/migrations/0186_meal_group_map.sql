-- #1810 Part 2: the owner's map shows a grouped meal once per area. Each photo
-- keeps its own place and area; only the marker's meal list and count collapse
-- to the group's first photo, with the group's summed calories.
begin;
set local lock_timeout='1s';
set local statement_timeout='5s';

create or replace function public.map_my_places() returns jsonb
language plpgsql stable security definer set search_path=public,pg_temp as $$
declare uid uuid:=auth.uid(); result jsonb;
begin
 if uid is null then raise exception 'Sign in required' using errcode='42501'; end if;
 with raw as (
  select p.id, p.user_id, p.caption, p.eaten_at, l.lat, l.lng,
    coalesce((select m2.post_id from public.meal_group_posts g
      join public.meal_group_posts m2 on m2.group_id=g.group_id
      join public.posts p2 on p2.id=m2.post_id and p2.deleted_at is null and p2.status='ready'
      where g.post_id=p.id order by m2.position, m2.post_id limit 1), p.id) as meal_key,
    (select sum(n.calories) from public.current_post_items i
      join public.item_nutrition n on n.post_item_id=i.id where i.post_id=p.id) as kcal
  from public.posts p
  join public.post_locations l on l.post_id=p.id
  where p.user_id=uid and p.deleted_at is null and p.status='ready'
 ), located as (
  -- A group belongs to its first photo's map area, so it is counted once.
  select r.id, r.user_id, r.caption, r.eaten_at, r.lat, r.lng,
    public.map_area_id(rl.lat,rl.lng) as area_id, r.meal_key, r.kcal
  from raw r join public.post_locations rl on rl.post_id=r.meal_key
 ), grouped as (
  select g.area_id, count(distinct g.meal_key)::integer as meal_count,
    min(g.lat) as sample_lat, min(g.lng) as sample_lng,
    max(g.eaten_at) as newest
  from located g group by g.area_id
 )
 select jsonb_build_object(
  'places', coalesce((
   select jsonb_agg(jsonb_build_object(
    'id', gr.area_id,
    'lat', c.lat,
    'lng', c.lng,
    'count', gr.meal_count,
    'meals', (
     select jsonb_agg(jsonb_build_object(
      'id', p.id,
      'caption', p.caption,
      'eaten_at', p.eaten_at,
      'kcal', (select sum(g2.kcal) from located g2 where g2.meal_key=p.id)
     ) order by p.eaten_at desc, p.id desc)
     from located p where p.area_id=gr.area_id and p.id=p.meal_key
    )
   ) order by gr.newest desc, gr.area_id)
   from grouped gr
   cross join lateral public.map_area_center(gr.sample_lat,gr.sample_lng) c
  ), '[]'::jsonb),
  'noLocation', (
   select count(*)::integer from public.posts p
   where p.user_id=uid and p.deleted_at is null and p.status='ready'
     and not exists(select 1 from public.post_locations l where l.post_id=p.id)
   )
 ) into result;
 return result;
end $$;
revoke all on function public.map_my_places() from public,anon;
grant execute on function public.map_my_places() to authenticated,service_role;

notify pgrst,'reload schema';
commit;
