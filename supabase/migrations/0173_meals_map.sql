-- #1261: the map of meals. Two maps share one 500 m grid computed only on the
-- server. No meal latitude or longitude is returned by any map read.
-- Saved places (#1592) stay in RT's gate; the one clause #1592 adds is marked.
begin;
set local lock_timeout='1s';
set local statement_timeout='5s';

-- "Show on the map" is off by default, per meal, and only for public meals.
alter table public.posts add column show_on_map boolean not null default false;
alter table public.post_upload_drafts add column show_on_map boolean not null default false;

-- A meal that is not shared with Everyone can never stay on the map.
-- A saved location is also required (checked by the owner RPC and the map reads).
create function public.clear_show_on_map_outside_everyone() returns trigger
language plpgsql set search_path=public,pg_temp as $$
begin
 if new.show_on_map and (new.visibility is distinct from 'everyone'
   or (tg_op='UPDATE' and not exists(select 1 from public.post_locations where post_id=new.id))) then
  new.show_on_map:=false;
 end if;
 return new;
end $$;
revoke all on function public.clear_show_on_map_outside_everyone() from public,anon,authenticated,service_role;
create trigger posts_show_on_map_public before insert or update of visibility,show_on_map on public.posts
 for each row execute function public.clear_show_on_map_outside_everyone();

-- One deterministic grid of about 500 m. The longitude step follows the latitude
-- band so cells stay close to 500 m at every latitude. A cell's centre is a
-- grid point, never a meal's position.
create function public.map_area_step(p_lat double precision) returns double precision
language sql immutable as $$
 select 0.0045 / greatest(cos(radians(-90 + (floor((p_lat+90)/0.0045)+0.5)*0.0045)), 0.1)
$$;
create function public.map_area_id(p_lat double precision, p_lng double precision) returns text
language sql immutable as $$
 select floor((p_lat+90)/0.0045)::bigint::text || ':' ||
   floor((p_lng+180)/public.map_area_step(p_lat))::bigint::text
$$;
create function public.map_area_center(p_lat double precision, p_lng double precision)
returns table(lat double precision, lng double precision)
language sql immutable as $$
 select (-90 + (band+0.5)*0.0045)::double precision,
   (-180 + (floor((p_lng+180)/public.map_area_step(p_lat))+0.5)*public.map_area_step(p_lat))::double precision
 from (select floor((p_lat+90)/0.0045) as band) v
$$;
revoke all on function public.map_area_step(double precision),public.map_area_id(double precision,double precision),
 public.map_area_center(double precision,double precision) from public,anon,authenticated,service_role;

create index post_locations_lat_lng on public.post_locations(lat,lng);

-- Map 1, the owner's own map. Grouped by the same single 500 m distance rule;
-- until #1592 every group is an unnamed place. Returns only cell centres,
-- counts, meal ids/captions/times/energy and the count of meals with no location.
create function public.map_my_places() returns jsonb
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
revoke all on function public.map_my_places() from public,anon;
grant execute on function public.map_my_places() to authenticated,service_role;

-- Map 2, the area map. Public meals with the switch on, grouped into about
-- 500 m cells. An area is returned only when at least two different people have
-- meals in it. Only area ids, cell centres, counts and meal ids leave the server.
create function public.map_public_areas(
  p_min_lat double precision, p_min_lng double precision,
  p_max_lat double precision, p_max_lng double precision
) returns table(area_id text, center_lat double precision, center_lng double precision,
  meal_count integer, meal_ids uuid[])
language plpgsql stable security definer set search_path=public,pg_temp as $$
begin
 if p_min_lat is null or p_min_lng is null or p_max_lat is null or p_max_lng is null
  or p_min_lat < -90 or p_max_lat > 90 or p_min_lng < -180 or p_max_lng > 180
  or p_min_lat >= p_max_lat or p_min_lng >= p_max_lng
  or p_max_lat - p_min_lat > 20 or p_max_lng - p_min_lng > 20 then
  raise exception 'Invalid map bounds' using errcode='22023';
 end if;
 return query
 with eligible as (
  select p.id, p.user_id, p.eaten_at, l.lat, l.lng,
    public.map_area_id(l.lat,l.lng) as area_id
  from public.posts p
  join public.post_locations l on l.post_id=p.id
  where p.visibility='everyone' and p.status='ready' and p.deleted_at is null
    and p.eaten_at <= now() + interval '5 minutes'
    and p.show_on_map
    and public.photo_screen_allows(p.id,null)
    and l.lat between p_min_lat-0.01 and p_max_lat+0.01
    and l.lng between p_min_lng-0.01 and p_max_lng+0.01
    -- #1592 adds one clause here: meals within the same-place distance of any
    -- of the poster's saved places are excluded.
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
 cross join lateral public.map_area_center(g.sample_lat,g.sample_lng) c
 where c.lat between p_min_lat and p_max_lat and c.lng between p_min_lng and p_max_lng
 order by g.meal_count desc, g.area_id
 limit 200;
end $$;
revoke all on function public.map_public_areas(double precision,double precision,double precision,double precision) from public;
grant execute on function public.map_public_areas(double precision,double precision,double precision,double precision) to anon,authenticated,service_role;

-- Owner-only switch for an existing public meal.
create function public.set_post_show_on_map(p_post_id uuid, p_show_on_map boolean) returns boolean
language plpgsql security definer set search_path=public,pg_temp as $$
declare target public.posts;
begin
 if auth.uid() is null then raise exception 'Sign in required' using errcode='42501'; end if;
 if p_show_on_map is null then raise exception 'Invalid map setting' using errcode='22023'; end if;
 select * into target from public.posts
   where id=p_post_id and user_id=auth.uid() and deleted_at is null for update;
 if not found then raise exception 'Post not found' using errcode='42501'; end if;
 if p_show_on_map then
  if target.visibility<>'everyone' then
   raise exception 'Only public meals can be on the map' using errcode='22023';
  end if;
  if target.status<>'ready' then
   raise exception 'Wait for this meal to be ready' using errcode='22023';
  end if;
  if not exists(select 1 from public.post_locations where post_id=target.id) then
   raise exception 'Save location is required for the map' using errcode='22023';
  end if;
 end if;
 update public.posts set show_on_map=p_show_on_map where id=target.id;
 return p_show_on_map;
end $$;
revoke all on function public.set_post_show_on_map(uuid,boolean) from public,anon;
grant execute on function public.set_post_show_on_map(uuid,boolean) to authenticated,service_role;

-- Carry show_on_map from the draft into the published meal. Only an Everyone
-- meal with a saved location keeps the switch on.
create or replace function public.publish_uploaded_post(p_operation_id uuid,p_user_id uuid) returns uuid
language plpgsql security definer set search_path=public,pg_temp as $$
declare draft public.post_upload_drafts; result uuid; map_on boolean;
begin
 perform pg_advisory_xact_lock(hashtextextended(p_operation_id::text,0));
 select * into draft from public.post_upload_drafts
   where id=p_operation_id and user_id=p_user_id for update;
 if not found then raise exception 'Draft not found' using errcode='42501'; end if;
 result:=public.publish_uploaded_post_before_audience(p_operation_id,p_user_id);
 if not draft.published then
  map_on:=coalesce(draft.show_on_map,false)
   and coalesce(draft.audience,(select visibility from public.posts where id=result),'only_me')='everyone'
   and exists(select 1 from public.post_locations where post_id=result);
  update public.posts set
    visibility=coalesce(draft.audience,visibility),
    show_on_map=map_on
   where id=result and user_id=p_user_id;
  if not found then raise exception 'Published meal not found' using errcode='42501'; end if;
 end if;
 return result;
end $$;
revoke all on function public.publish_uploaded_post(uuid,uuid) from public,anon,authenticated;
grant execute on function public.publish_uploaded_post(uuid,uuid) to service_role;

-- Accept p_show_on_map on the existing service-only publication dispatch.
alter function public.publish_authored_post_before_upload_generations(text,jsonb,text) rename to publish_authored_post_before_show_on_map;
create function public.publish_authored_post_before_upload_generations(p_kind text,p_args jsonb,p_author_locale text)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare result jsonb; map_on boolean;
begin
 if p_kind='upload_reserve' and (p_args ? 'p_show_on_map') then
  if jsonb_typeof(p_args->'p_show_on_map') not in ('boolean','null') then
   raise exception 'Invalid map setting' using errcode='22023';
  end if;
  -- Only an Everyone meal with a saved location keeps the map switch on.
  -- The caller sends p_audience; when it is absent the switch stays off.
  map_on:=coalesce(coalesce((p_args->>'p_show_on_map')::boolean,false)
    and nullif(p_args->'p_location','null'::jsonb) is not null
    and coalesce(p_args->>'p_audience','')='everyone', false);
  result:=public.publish_authored_post_before_show_on_map(p_kind,p_args,p_author_locale);
  if not coalesce((result->>'published')::boolean,false) then
   update public.post_upload_drafts set show_on_map=map_on
    where id=(p_args->>'p_operation_id')::uuid
      and user_id=(p_args->>'p_user_id')::uuid and not published;
  end if;
  return result;
 end if;
 return public.publish_authored_post_before_show_on_map(p_kind,p_args,p_author_locale);
end $$;
-- Both layers under the top entrypoint stay revoked from every caller: the
-- wrapper is security definer and calls the renamed layer as its owner.
revoke all on function public.publish_authored_post_before_upload_generations(text,jsonb,text) from public,anon,authenticated,service_role;
revoke all on function public.publish_authored_post_before_show_on_map(text,jsonb,text) from public,anon,authenticated,service_role;
revoke all on function public.publish_uploaded_post_before_audience(uuid,uuid) from public,anon,authenticated,service_role;

notify pgrst,'reload schema';
commit;
