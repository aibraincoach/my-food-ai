begin;
set local lock_timeout = '1s';
set local statement_timeout = '30s';

-- #1917 PPLX medium: idempotent join when the group is already at the member cap.
create or replace function public.join_meal_group(p_group_id uuid, p_post_id uuid, p_time_zone text default 'UTC') returns jsonb
language plpgsql security definer set search_path=public, pg_temp as $$
declare g public.meal_groups; uid uuid := auth.uid(); p record; last record; before_r record; after_r record;
  max_m double precision := public.meal_group_distance_metres(); gap constant interval := interval '30 minutes'; pos int; members int; max_mem int := public.meal_group_max_members();
begin
 if uid is null and auth.role() = 'service_role' then
  select user_id into uid from public.meal_groups where id = p_group_id;
 end if;
 if uid is null then raise exception 'Sign in required' using errcode='42501'; end if;
 if p_time_zone is null or not exists(select 1 from pg_timezone_names where name=p_time_zone) then raise exception 'Invalid time zone' using errcode='22023'; end if;
 select * into g from public.meal_groups where id = p_group_id and user_id = uid for update;
 if not found then raise exception 'Meal unavailable' using errcode='42501'; end if;
 select count(*) into members from public.meal_group_posts where group_id = p_group_id;
 if exists(select 1 from public.meal_group_posts where group_id = p_group_id and post_id = p_post_id) then
  return jsonb_build_object('ok', true, 'group_id', p_group_id, 'joined', 0);
 end if;
 if members >= max_mem then raise exception 'Too many photos' using errcode='22023'; end if;
 if exists(select 1 from public.meal_group_posts where post_id = p_post_id and user_id = uid) then raise exception 'A photo is already in another meal' using errcode='PT409'; end if;
 if not exists(select 1 from public.meal_group_posts gp join public.posts p2 on p2.id = gp.post_id
   where gp.group_id = p_group_id and p2.deleted_at is null) then
  raise exception 'Meal unavailable' using errcode='42501';
 end if;
 select p2.id, p2.visibility, (p2.eaten_at at time zone p_time_zone)::date as day, p2.eaten_at, l.lat, l.lng into p
  from public.posts p2 left join public.post_locations l on l.post_id = p2.id
  where p2.id = p_post_id and p2.user_id = uid and p2.deleted_at is null and p2.status = 'ready';
 if not found or p.lat is null or p.lng is null then raise exception 'A photo has no place' using errcode='22023'; end if;
 select p3.eaten_at, p3.visibility, (p3.eaten_at at time zone p_time_zone)::date as day, l.lat, l.lng into last
  from public.meal_group_posts gp join public.posts p3 on p3.id = gp.post_id left join public.post_locations l on l.post_id = p3.id
  where gp.group_id = p_group_id and p3.deleted_at is null order by p3.eaten_at desc, p3.id desc limit 1;
 if last.visibility is distinct from p.visibility then raise exception 'Photos have different audiences' using errcode='22023'; end if;
 if last.day is distinct from p.day then raise exception 'A meal cannot cross midnight' using errcode='22023'; end if;
 select p3.id, p3.eaten_at, l.lat, l.lng into before_r
  from public.meal_group_posts gp join public.posts p3 on p3.id = gp.post_id left join public.post_locations l on l.post_id = p3.id
  where gp.group_id = p_group_id and p3.deleted_at is null and p3.eaten_at <= p.eaten_at order by p3.eaten_at desc, p3.id desc limit 1;
 select p3.id, p3.eaten_at, l.lat, l.lng into after_r
  from public.meal_group_posts gp join public.posts p3 on p3.id = gp.post_id left join public.post_locations l on l.post_id = p3.id
  where gp.group_id = p_group_id and p3.deleted_at is null and p3.eaten_at > p.eaten_at order by p3.eaten_at asc, p3.id asc limit 1;
 if before_r.id is not null then
  if p.eaten_at - before_r.eaten_at > gap then raise exception 'Photos are more than 30 minutes apart' using errcode='22023'; end if;
  if before_r.lat is null or before_r.lng is null or public.meal_group_distance_m(before_r.lat, before_r.lng, p.lat, p.lng) > max_m then raise exception 'Photos are more than 150 m apart' using errcode='22023'; end if;
 end if;
 if after_r.id is not null then
  if after_r.eaten_at - p.eaten_at > gap then raise exception 'Photos are more than 30 minutes apart' using errcode='22023'; end if;
  if after_r.lat is null or after_r.lng is null or public.meal_group_distance_m(after_r.lat, after_r.lng, p.lat, p.lng) > max_m then raise exception 'Photos are more than 150 m apart' using errcode='22023'; end if;
 end if;
 select coalesce(max(position) + 1, 0) into pos from public.meal_group_posts where group_id = p_group_id;
 insert into public.meal_group_posts(group_id, post_id, user_id, position, auto_join_pending)
  values (p_group_id, p_post_id, uid, pos, auth.role() = 'service_role');
 with ordered as (
  select gp.post_id, row_number() over (order by p2.eaten_at, p2.id) - 1 as new_position
   from public.meal_group_posts gp join public.posts p2 on p2.id = gp.post_id where gp.group_id = p_group_id
 )
 update public.meal_group_posts gp set position = o.new_position from ordered o where gp.group_id = p_group_id and gp.post_id = o.post_id;
 update public.meal_groups set updated_at = clock_timestamp() where id = p_group_id;
 return jsonb_build_object('ok', true, 'group_id', p_group_id, 'joined', 1);
end $$;

-- Align whole-meal share resolution with link DTO caps (200 photos, 2000 items).
create or replace function public.read_meal_share_link(p_sha256 text) returns jsonb
language plpgsql stable security definer set search_path=public, pg_temp as $$
declare result jsonb;
begin
  select jsonb_build_object(
    'id',p.id,'caption',case when l.show_name then p.caption else public.hide_shared_handle(p.caption,author.handle) end,'eaten_at',p.eaten_at,
    'show_name',l.show_name,
    'handle',case when l.show_name then author.handle else null end,
    'avatar_url',case when l.show_name and author.avatar_media_id is not null
      then '/a/'||author.avatar_media_id::text||'_'||author.avatar_secret||'.webp' else null end,
    'photos',coalesce((select jsonb_agg(jsonb_build_object('media_id',m.id,'post_id',m.post_id,'width',m.width,'height',m.height)order by m.position,m.id)
      from public.post_media m where m.post_id=p.id and m.kind='photo'),'[]'::jsonb),
    'items',coalesce((select jsonb_agg(jsonb_build_object(
      'id',i.id,'name',case when l.show_name then i.name else public.hide_shared_handle(i.name,author.handle) end,'portion_text',i.portion_text,'portion_grams',i.portion_grams,
      'calories',n.calories,'protein_g',n.protein_g,'carbs_g',n.carbs_g,'fat_g',n.fat_g,
      'fibre_g',n.fibre_g,'sugar_g',n.sugar_g,'sodium_mg',n.sodium_mg,
      'micronutrients','[]'::jsonb,'not_eaten_grams',i.not_eaten_grams,
      'not_eaten_calories',i.not_eaten_calories,'not_eaten_count_text',i.not_eaten_count_text,
      'count_text',i.count_text
    )order by i.created_at,i.id)from public.post_items i left join public.item_nutrition n on n.post_item_id=i.id
      where i.post_id=p.id and i.superseded_at is null),'[]'::jsonb)
  ) into result
  from public.meal_share_links l join public.posts p on p.id=l.post_id
    join public.profiles author on author.id=p.user_id
    where public.photo_screen_allows(p.id,null) and l.secret_sha256=p_sha256 and l.enabled and p.deleted_at is null and p.status='ready';
  if result is not null then return result; end if;

  select jsonb_build_object(
    'id',first_post.id,
    'caption',case when gl.show_name then coalesce(first_caption.caption,first_post.caption)
      else public.hide_shared_handle(coalesce(first_caption.caption,first_post.caption),author.handle) end,
    'eaten_at',first_post.eaten_at,
    'show_name',gl.show_name,
    'handle',case when gl.show_name then author.handle else null end,
    'avatar_url',case when gl.show_name and author.avatar_media_id is not null
      then '/a/'||author.avatar_media_id::text||'_'||author.avatar_secret||'.webp' else null end,
    'photos',coalesce((select jsonb_agg(jsonb_build_object('media_id',m.id,'post_id',m.post_id,'width',m.width,'height',m.height)order by gp.position,m.position,m.id)
      from public.meal_group_posts gp join public.post_media m on m.post_id=gp.post_id and m.kind='photo'
      where gp.group_id=g.id),'[]'::jsonb),
    'items',coalesce((select jsonb_agg(jsonb_build_object(
      'id',i.id,'name',case when gl.show_name then i.name else public.hide_shared_handle(i.name,author.handle) end,'portion_text',i.portion_text,'portion_grams',i.portion_grams,
      'calories',n.calories,'protein_g',n.protein_g,'carbs_g',n.carbs_g,'fat_g',n.fat_g,
      'fibre_g',n.fibre_g,'sugar_g',n.sugar_g,'sodium_mg',n.sodium_mg,
      'micronutrients','[]'::jsonb,'not_eaten_grams',i.not_eaten_grams,
      'not_eaten_calories',i.not_eaten_calories,'not_eaten_count_text',i.not_eaten_count_text,
      'count_text',i.count_text
    )order by gp.position,i.created_at,i.id)from public.meal_group_posts gp
      join public.post_items i on i.post_id=gp.post_id and i.superseded_at is null
      left join public.item_nutrition n on n.post_item_id=i.id
      where gp.group_id=g.id),'[]'::jsonb)
  ) into result
  from public.meal_group_share_links gl join public.meal_groups g on g.id=gl.group_id
    join public.profiles author on author.id=g.user_id
    join lateral (select p.* from public.meal_group_posts gp join public.posts p on p.id=gp.post_id
      where gp.group_id=g.id order by gp.position,gp.post_id limit 1) first_post on true
    left join lateral (select p.caption from public.meal_group_posts gp join public.posts p on p.id=gp.post_id
      where gp.group_id=g.id and btrim(coalesce(p.caption,''))<>'' order by gp.position,gp.post_id limit 1) first_caption on true
    where gl.secret_sha256=p_sha256 and gl.enabled
      and (select count(*) from public.meal_group_posts m where m.group_id=g.id) between 2 and public.meal_group_max_members()
      and (select bool_and(p.deleted_at is null and p.status='ready' and public.photo_screen_allows(p.id,null))
        from public.meal_group_posts m join public.posts p on p.id=m.post_id where m.group_id=g.id)
      and (select count(*) from public.meal_group_posts gp join public.post_media m on m.post_id=gp.post_id and m.kind='photo' where gp.group_id=g.id)
        <= public.meal_group_max_members()
      and (select count(*) from public.meal_group_posts gp join public.post_items i on i.post_id=gp.post_id and i.superseded_at is null where gp.group_id=g.id) <= 2000;
  return result;
end $$;

-- owner-agent feed: one card per group at the lowest-position ready member, not only when the rep shares a page.
create or replace function public.owner_mcp_get_feed(p_actor uuid,p_token uuid,p_tool text,p_target uuid,p_before timestamptz default null,p_before_id uuid default null,p_limit integer default 20)returns jsonb
language plpgsql security definer set search_path=public,pg_temp as $$
declare content jsonb; filtered jsonb; fetch_lim int;
begin
 perform public.owner_mcp_set_context(p_actor,p_token,p_tool);
 if p_limit is null or p_limit<1 or p_limit>50 then raise exception 'Unavailable'using errcode='22023';end if;
 fetch_lim:=least(greatest(p_limit*4,20),200);
 content:=public.admin_read_content(p_actor,'feed',p_target,null,p_before,p_before_id,fetch_lim);
 select coalesce(jsonb_agg(p order by ord),'[]'::jsonb) into filtered from (
  select p, ord from jsonb_array_elements(coalesce(content->'posts','[]'::jsonb)) with ordinality t(p,ord)
  where not exists (
   select 1 from public.meal_group_posts self
    join public.meal_group_posts earlier on earlier.group_id=self.group_id
      and (earlier.position,earlier.post_id)<(self.position,self.post_id)
    join public.posts ep on ep.id=earlier.post_id
   where self.post_id=(p->>'id')::uuid
    and ep.deleted_at is null and ep.status='ready'
  )
  limit p_limit
 ) reps;
 return content||jsonb_build_object('posts',coalesce(filtered,'[]'::jsonb));
end$$;

drop function if exists public.split_meal_group(uuid);
create or replace function public.split_meal_group(p_group_id uuid, p_time_zone text default 'UTC') returns jsonb
language plpgsql security definer set search_path=public,pg_temp as $$
declare uid uuid := auth.uid(); n int; first_post uuid; chain uuid[]; anchor uuid;
begin
 if uid is null then raise exception 'Sign in required' using errcode='42501'; end if;
 if p_time_zone is null or not exists(select 1 from pg_timezone_names where name = p_time_zone) then
  raise exception 'Invalid time zone' using errcode='22023';
 end if;
 select gp.post_id into first_post from public.meal_group_posts gp
  where gp.group_id = p_group_id and gp.user_id = uid order by gp.position, gp.post_id limit 1;
 delete from public.meal_groups where id = p_group_id and user_id = uid;
 get diagnostics n = row_count;
 if n > 0 and first_post is not null then
  chain := public.meal_group_sitting(uid, first_post, p_time_zone);
  if coalesce(cardinality(chain), 0) >= 1 then
   anchor := chain[1];
   insert into public.meal_group_dismissals(user_id, anchor_post_id) values (uid, anchor) on conflict do nothing;
  end if;
 end if;
 return jsonb_build_object('ok', true, 'split', n > 0);
end $$;
revoke all on function public.split_meal_group(uuid, text) from public, anon, authenticated;
grant execute on function public.split_meal_group(uuid, text) to authenticated, service_role;
revoke all on function public.owner_mcp_get_feed(uuid,uuid,text,uuid,timestamptz,uuid,integer)from public,anon,authenticated,service_role;
grant execute on function public.owner_mcp_get_feed(uuid,uuid,text,uuid,timestamptz,uuid,integer)to service_role;

create or replace function public.read_meal_group_notifications() returns jsonb
language sql stable security definer set search_path=public, pg_temp as $$
 select coalesce(jsonb_agg(jsonb_build_object(
   'id', q.id, 'anchor_post_id', q.anchor_post_id, 'post_ids', q.post_ids,
   'count', cardinality(q.post_ids), 'sent_at', q.sent_at, 'push_outcome', q.push_outcome
  ) order by coalesce(q.sent_at, q.updated_at) desc, q.id desc), '[]'::jsonb)
 from public.meal_group_questions q
 where q.user_id = auth.uid() and q.answered_at is null and cardinality(q.post_ids) >= 3
  and (q.sent_at is not null or q.push_outcome in ('no_push', 'failed'))
  and not exists (select 1 from public.meal_group_posts gp where gp.post_id = any (q.post_ids))
  and not exists (select 1 from public.meal_group_dismissals d where d.user_id = q.user_id and d.anchor_post_id = q.anchor_post_id)
  and not exists (select 1 from public.posts x where x.id = any (q.post_ids) and (x.deleted_at is not null or x.status <> 'ready'))
$$;
revoke all on function public.read_meal_group_notifications() from public, anon;
grant execute on function public.read_meal_group_notifications() to authenticated, service_role;

grant execute on function public.read_social_cards_for_posts(uuid[]) to anon;

create or replace function public.ack_meal_group_auto_join(p_post_id uuid) returns boolean
language plpgsql security definer set search_path=public, pg_temp as $$
declare changed boolean;
begin
 if auth.uid() is null then raise exception 'Sign in required' using errcode='42501'; end if;
 update public.meal_group_posts
  set auto_join_pending = false
  where post_id = p_post_id and user_id = auth.uid()
  returning true into changed;
 return coalesce(changed, false);
end $$;
revoke all on function public.ack_meal_group_auto_join(uuid) from public, anon, authenticated;
grant execute on function public.ack_meal_group_auto_join(uuid) to authenticated, service_role;

notify pgrst, 'reload schema';
commit;