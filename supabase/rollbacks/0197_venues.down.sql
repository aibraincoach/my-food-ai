-- Rollback for 0197: remove the venues link and restore the unnamed-place owner map.
begin;
set local lock_timeout = '1s';
set local statement_timeout = '30s';

-- Restore #1810 meal-group map collapsing (0186), without venue pins.
create or replace function public.map_my_places() returns jsonb
language plpgsql stable security definer set search_path=public,pg_temp as $$
declare uid uuid:=auth.uid(); result jsonb;
begin
 if uid is null or coalesce((auth.jwt()->>'is_anonymous')::boolean, false) then raise exception 'Sign in required' using errcode='42501'; end if;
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

-- 0198 may have left publish_uploaded_post_before_saved writing venue; restore pre-0197 column shape first.
create or replace function public.publish_uploaded_post_before_saved(p_operation_id uuid, p_user_id uuid)
returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare d public.post_upload_drafts; s jsonb; path text; directory text; cleanup_status text; cleanup_due timestamptz;
begin
  perform pg_advisory_xact_lock(hashtextextended(p_operation_id::text, 0));
  select * into d from public.post_upload_drafts where id = p_operation_id and user_id = p_user_id for update;
  if not found then raise exception 'Draft not found' using errcode = '42501'; end if;
  if d.published then
    if not exists (select 1 from public.posts where id = d.id and user_id = p_user_id) then
      raise exception 'Post was removed' using errcode = '22023';
    end if;
    return d.id;
  end if;
  if d.cleanup_job_id is not null then
    select status, run_after into cleanup_status, cleanup_due from public.jobs where id = d.cleanup_job_id for update;
    if not found or cleanup_status <> 'queued' or cleanup_due <= clock_timestamp() then
      raise exception 'Upload draft expired; select the photos again' using errcode = '22023';
    end if;
  end if;
  directory := p_user_id::text || '/' || d.id::text || '/';
  if d.upload_generation is not null then
    directory := directory || 'photos/' || d.upload_generation::text || '/';
  end if;
  for s in select value from jsonb_array_elements(d.shots) loop
    path := directory || (s->>'position') || '.jpg';
    if not exists (
      select 1 from storage.objects where bucket_id = 'media' and name = path
        and coalesce((metadata->>'size')::bigint, 0) > 0
    ) or not exists (
      select 1 from storage.objects where bucket_id = 'media' and name = regexp_replace(path, '[.]jpg$', '.feed.jpg')
        and coalesce((metadata->>'size')::bigint, 0) > 0
    ) then
      raise exception 'Photo upload is incomplete; retry the upload' using errcode = '22023';
    end if;
  end loop;
  insert into public.posts (id, user_id, caption, eaten_at, status)
    values (d.id, d.user_id, d.caption, d.eaten_at, 'queued');
  if d.location is not null then
    insert into public.post_locations (post_id, lat, lng, accuracy_m)
      values (d.id, (d.location->>'lat')::double precision, (d.location->>'lng')::double precision, (d.location->>'accuracy_m')::double precision);
  end if;
  for s in select value from jsonb_array_elements(d.shots) loop
    insert into public.post_media (post_id, storage_path, position, width, height, phash)
      values (d.id, directory || (s->>'position') || '.jpg', (s->>'position')::integer, (s->>'width')::integer, (s->>'height')::integer, (s->>'phash')::bigint);
  end loop;
  insert into public.jobs (id, post_id, kind, priority, status) values (d.id, d.id, 'analyze', 100, 'queued');
  if d.cleanup_job_id is not null then
    delete from public.jobs where id = d.cleanup_job_id and status = 'queued';
  end if;
  update public.post_upload_drafts
    set published = true, caption = '', location = null, shots = '[]'::jsonb, eaten_at = null, cleanup_job_id = null
    where id = d.id;
  return d.id;
end $$;

alter table public.post_upload_drafts drop column if exists venue;
drop table if exists public.venues;

notify pgrst, 'reload schema';
commit;
