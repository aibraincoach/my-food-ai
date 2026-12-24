-- #1592 Round 108: a meal's place is a real Overture venue (GERS id), never a
-- private label made from a person's location or typed text.
begin;
set local lock_timeout = '1s';
set local statement_timeout = '30s';

create table public.venues(
  id text primary key check (char_length(id) between 1 and 64),
  name text not null check (char_length(name) between 1 and 200),
  category text,
  address text,
  lat double precision not null check (lat between -90 and 90),
  lng double precision not null check (lng between -180 and 180),
  confidence numeric check (confidence >= 0 and confidence <= 1),
  source text,
  release text not null,
  closed boolean not null default false,
  updated_at timestamptz not null default clock_timestamp()
);
alter table public.venues enable row level security;
revoke all on public.venues from public, anon, authenticated;
grant select, insert, update on public.venues to service_role;

alter table public.post_upload_drafts add column if not exists venue jsonb;

alter table public.post_locations add column if not exists place_id text references public.venues(id) on delete set null;
alter table public.post_locations add column if not exists place_distance_m real check (place_distance_m is null or place_distance_m >= 0);
create index if not exists post_locations_place_idx on public.post_locations(place_id) where place_id is not null;

create or replace function public.place_distance_m(a_lat double precision, a_lng double precision, b_lat double precision, b_lng double precision)
returns double precision language sql immutable parallel safe set search_path = pg_catalog as $$
  select 6371000 * 2 * asin(sqrt(least(1.0, power(sin(radians(b_lat - a_lat) / 2), 2)
    + cos(radians(a_lat)) * cos(radians(b_lat)) * power(sin(radians(b_lng - a_lng) / 2), 2))))
$$;

create or replace function public.same_place(a_lat double precision, a_lng double precision, b_lat double precision, b_lng double precision)
returns boolean language sql immutable parallel safe set search_path = public, pg_catalog as $$
  select public.place_distance_m(a_lat, a_lng, b_lat, b_lng) <= 150
$$;

create or replace function public.upsert_venue(
  p_id text, p_name text, p_category text, p_address text,
  p_lat double precision, p_lng double precision, p_confidence numeric,
  p_source text, p_release text
) returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  insert into public.venues(id, name, category, address, lat, lng, confidence, source, release, closed, updated_at)
  values (p_id, btrim(p_name), nullif(btrim(coalesce(p_category, '')), ''), nullif(btrim(coalesce(p_address, '')), ''),
    p_lat, p_lng, p_confidence, p_source, p_release, false, clock_timestamp())
  on conflict (id) do update set
    name = excluded.name, category = excluded.category, address = excluded.address,
    lat = excluded.lat, lng = excluded.lng, confidence = excluded.confidence,
    source = excluded.source, release = excluded.release, closed = false, updated_at = clock_timestamp();
end $$;
revoke all on function public.upsert_venue(text,text,text,text,double precision,double precision,numeric,text,text) from public, anon, authenticated;
grant execute on function public.upsert_venue(text,text,text,text,double precision,double precision,numeric,text,text) to service_role;

-- A refresh for a newer release keeps ids and marks venues absent from the new release closed.
create or replace function public.mark_closed_venues(p_ids text[]) returns integer
language plpgsql security definer set search_path = public, pg_temp as $$
declare n integer;
begin
  if p_ids is null then raise exception 'Venue ids are required' using errcode = '22023'; end if;
  update public.venues set closed = true, updated_at = clock_timestamp() where id = any(p_ids) and not closed;
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.mark_closed_venues(text[]) from public, anon, authenticated;
grant execute on function public.mark_closed_venues(text[]) to service_role;

create or replace function public.owned_meal(p_post uuid) returns void
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if coalesce((auth.jwt()->>'is_anonymous')::boolean, false) then raise exception 'Sign in required' using errcode = '42501'; end if;
  if not exists (select 1 from public.posts where id = p_post and user_id = auth.uid() and deleted_at is null) then
    raise exception 'Meal not found' using errcode = 'P0002';
  end if;
end $$;

-- The owner's own meal shows its venue; no other reader reaches this.
create or replace function public.meal_venue(p_post uuid)
returns table(place_id text, name text, category text, address text, distance_m real, lat double precision, lng double precision, has_location boolean)
language sql stable security definer set search_path = public, pg_temp as $$
  select l.place_id, v.name, v.category, v.address, l.place_distance_m, l.lat, l.lng, l.post_id is not null
  from public.posts m
  left join public.post_locations l on l.post_id = m.id
  left join public.venues v on v.id = l.place_id
  where m.id = p_post and m.user_id = auth.uid() and m.deleted_at is null
    and not coalesce((auth.jwt()->>'is_anonymous')::boolean, false)
$$;

-- Move the meal to a real venue in one transaction: the meal takes the venue's
-- point, the distance measured from the given point (or its saved point) is
-- stored, and Show on the map turns off.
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
revoke all on function public.move_meal_to_venue_for(uuid,uuid,text,double precision,double precision) from public, anon, authenticated;
grant execute on function public.move_meal_to_venue_for(uuid,uuid,text,double precision,double precision) to service_role;

create or replace function public.move_meal_to_venue(p_post uuid, p_venue text, p_from_lat double precision default null, p_from_lng double precision default null)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform public.owned_meal(p_post);
  perform public.move_meal_to_venue_for(p_post, auth.uid(), p_venue, p_from_lat, p_from_lng);
end $$;

-- Remove the venue from the meal; the meal and its coordinates stay.
create or replace function public.unlink_meal_venue(p_post uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform public.owned_meal(p_post);
  update public.post_locations set place_id = null, place_distance_m = null where post_id = p_post;
end $$;

-- "Find the venue" on a grey pin: every meal at that unnamed pin takes the venue,
-- or none on failure, in one transaction.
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

-- Owner map: venue pins show the venue name; unnamed clusters stay grey; grouped meals
-- collapse to the earliest ready member once per cluster (#1810 + #1592).
create or replace function public.map_my_places() returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare uid uuid := auth.uid(); result jsonb;
begin
  if uid is null or coalesce((auth.jwt()->>'is_anonymous')::boolean, false) then raise exception 'Sign in required' using errcode = '42501'; end if;
  with raw as (
    select p.id, p.user_id, p.caption, p.eaten_at, l.lat, l.lng, l.place_id,
      v.name as venue_name, v.lat as venue_lat, v.lng as venue_lng,
      coalesce((select m2.post_id from public.meal_group_posts g
        join public.meal_group_posts m2 on m2.group_id = g.group_id
        join public.posts p2 on p2.id = m2.post_id and p2.deleted_at is null and p2.status = 'ready'
        where g.post_id = p.id order by m2.position, m2.post_id limit 1), p.id) as meal_key,
      (select sum(n.calories) from public.current_post_items i
        join public.item_nutrition n on n.post_item_id = i.id where i.post_id = p.id) as kcal
    from public.posts p
    join public.post_locations l on l.post_id = p.id
    left join public.venues v on v.id = l.place_id
    where p.user_id = uid and p.deleted_at is null and p.status = 'ready'
  ), located as (
    -- A group clusters on its earliest ready member's place (#1810); venue pins use that meal's link.
    select r.id, r.user_id, r.caption, r.eaten_at, r.lat, r.lng, r.meal_key, r.kcal,
      l_rep.place_id, v.name as venue_name, v.lat as venue_lat, v.lng as venue_lng,
      case when l_rep.place_id is not null then 'venue:' || l_rep.place_id
        else public.map_area_id(l_rep.lat, l_rep.lng) end as cluster_id,
      public.map_area_id(l_rep.lat, l_rep.lng) as area_id
    from raw r
    join public.post_locations l_rep on l_rep.post_id = r.meal_key
    left join public.venues v on v.id = l_rep.place_id
  ), grouped as (
    select g.cluster_id, max(g.venue_name) as venue_name,
      case when g.cluster_id like 'venue:%' then max(g.place_id) else null end as venue_id,
      max(g.area_id) as area_id,
      count(distinct g.meal_key)::integer as meal_count,
      min(g.lat) as sample_lat, min(g.lng) as sample_lng,
      max(g.venue_lat) as venue_lat, max(g.venue_lng) as venue_lng,
      max(g.eaten_at) as newest
    from located g group by g.cluster_id
  )
  select jsonb_build_object(
    'places', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', gr.cluster_id,
        'name', gr.venue_name,
        'venue_id', gr.venue_id,
        'area_id', gr.area_id,
        'lat', case when gr.venue_id is not null then coalesce(gr.venue_lat, gr.sample_lat) else c.lat end,
        'lng', case when gr.venue_id is not null then coalesce(gr.venue_lng, gr.sample_lng) else c.lng end,
        'count', gr.meal_count,
        'meals', (
          select jsonb_agg(jsonb_build_object(
            'id', p.id,
            'caption', p.caption,
            'eaten_at', p.eaten_at,
            'kcal', (select coalesce(sum(g2.kcal), 0) from located g2 where g2.meal_key = p.id)
          ) order by p.eaten_at desc, p.id desc)
          from located p where p.cluster_id = gr.cluster_id and p.id = p.meal_key
        )
      ) order by gr.newest desc, gr.cluster_id)
      from grouped gr
      left join lateral public.map_area_center(gr.sample_lat, gr.sample_lng) c on true
    ), '[]'::jsonb),
    'noLocation', (
      select count(*)::integer from public.posts p
      where p.user_id = uid and p.deleted_at is null and p.status = 'ready'
        and not exists (select 1 from public.post_locations l where l.post_id = p.id)
    )
  ) into result;
  return result;
end $$;

revoke all on function public.place_distance_m(double precision,double precision,double precision,double precision),
  public.same_place(double precision,double precision,double precision,double precision),
  public.owned_meal(uuid) from public, anon, authenticated;
revoke all on function public.meal_venue(uuid), public.move_meal_to_venue(uuid,text,double precision,double precision),
  public.unlink_meal_venue(uuid), public.move_area_meals_to_venue(text,text,uuid) from public, anon;
grant execute on function public.meal_venue(uuid), public.move_meal_to_venue(uuid,text,double precision,double precision),
  public.unlink_meal_venue(uuid), public.move_area_meals_to_venue(text,text,uuid) to authenticated;
revoke all on function public.map_my_places() from public, anon;
grant execute on function public.map_my_places() to authenticated, service_role;

notify pgrst, 'reload schema';
commit;
