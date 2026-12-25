-- #1592 / PR #1931 PPLX blocking follow-up: scrub draft venue on publish; fix owner-map null kcal.
begin;
set local lock_timeout = '1s';
set local statement_timeout = '30s';

-- Published tombstones may still carry venue JSON from before this migration.
update public.post_upload_drafts
  set venue = null
  where published = true and venue is not null;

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
    set published = true, caption = '', location = null, venue = null, shots = '[]'::jsonb, eaten_at = null, cleanup_job_id = null
    where id = d.id;
  return d.id;
end $$;

create or replace function public.map_my_places() returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare uid uuid := auth.uid(); result jsonb;
begin
  if uid is null or coalesce((auth.jwt()->>'is_anonymous')::boolean, false) then
    raise exception 'Sign in required' using errcode = '42501';
  end if;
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
            'kcal', (select sum(g2.kcal) from located g2 where g2.meal_key = p.id)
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

notify pgrst, 'reload schema';
commit;