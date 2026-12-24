-- Rollback for 0197: remove the venues link and restore the unnamed-place owner map.
begin;
set local lock_timeout = '1s';
set local statement_timeout = '30s';

create or replace function public.map_my_places() returns jsonb
language plpgsql stable security definer set search_path=public,pg_temp as $$
declare uid uuid:=auth.uid(); result jsonb;
begin
 if uid is null then raise exception 'Sign in required' using errcode='42501'; end if;
 with located as (
  select p.id, p.user_id, p.caption, p.eaten_at, l.lat, l.lng,
    public.map_area_id(l.lat,l.lng) as area_id
  from public.posts p
  join public.post_locations l on l.post_id=p.id
  where p.user_id=uid and p.deleted_at is null and p.status='ready'
 ), grouped as (
  select g.area_id, count(*)::integer as meal_count,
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
      'kcal', (select sum(n.calories) from public.current_post_items i
        join public.item_nutrition n on n.post_item_id=i.id where i.post_id=p.id)
     ) order by p.eaten_at desc, p.id desc)
     from public.posts p where p.id in (select id from located where area_id=gr.area_id)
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

drop function if exists public.move_area_meals_to_venue(text,text,uuid);
drop function if exists public.move_area_meals_to_venue(text,text);
drop function if exists public.same_place(double precision,double precision,double precision,double precision);
drop function if exists public.place_distance_m(double precision,double precision,double precision,double precision);
drop function if exists public.unlink_meal_venue(uuid);
drop function if exists public.move_meal_to_venue(uuid,text,double precision,double precision);
drop function if exists public.move_meal_to_venue_for(uuid,uuid,text,double precision,double precision);
drop function if exists public.meal_venue(uuid);
drop function if exists public.owned_meal(uuid);
drop function if exists public.mark_closed_venues(text[]);
drop function if exists public.upsert_venue(text,text,text,text,double precision,double precision,numeric,text,text);
drop index if exists public.post_locations_place_idx;
alter table public.post_locations drop column if exists place_distance_m;
alter table public.post_locations drop column if exists place_id;
alter table public.post_upload_drafts drop column if exists venue;
drop table if exists public.venues;

notify pgrst, 'reload schema';
commit;
