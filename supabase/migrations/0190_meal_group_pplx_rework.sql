-- #1917 PPLX rework (ec7d8eae): notification claims, group caps, worker read-only suggest,
-- owner MCP screening, profile count, batched social cards.
begin;
set local lock_timeout='1s';
set local statement_timeout='30s';

alter table public.meal_group_questions
  add column if not exists send_claimed_at timestamptz,
  add column if not exists push_attempts integer not null default 0,
  add column if not exists push_outcome text;

alter table public.meal_group_posts
  add column if not exists auto_join_pending boolean not null default false;

create or replace function public.meal_group_max_members() returns integer
language sql immutable parallel safe set search_path = '' as $$ select 200; $$;

create or replace function public.profile_meal_group_count_reduction(p_user_id uuid) returns integer
language plpgsql stable security definer set search_path=public,pg_temp as $$
begin
 if auth.role() <> 'service_role' and (auth.uid() is null or p_user_id is distinct from auth.uid()) then
  raise exception 'Forbidden' using errcode = '42501';
 end if;
 return coalesce((
  select sum(g.cnt - 1)::integer from (
   select count(*)::integer as cnt
    from public.meal_group_posts mgp
    join public.posts p on p.id = mgp.post_id and p.deleted_at is null
    where mgp.user_id = p_user_id
    group by mgp.group_id
    having count(*) >= 2
  ) g
 ), 0);
end;
$$;
revoke all on function public.profile_meal_group_count_reduction(uuid) from public,anon,authenticated;
grant execute on function public.profile_meal_group_count_reduction(uuid) to authenticated,service_role;

create or replace function public.claim_due_meal_group_notification() returns jsonb
language plpgsql security definer set search_path=public,pg_temp as $$
declare picked uuid; r public.meal_group_questions%rowtype;
begin
 select q.id into picked from public.meal_group_questions q
  join public.profiles p on p.id = q.user_id
  where p.group_notify is true and q.sent_at is null and q.answered_at is null and q.due_at <= clock_timestamp()
   and q.created_at <= clock_timestamp() - interval '30 minutes'
   and cardinality(q.post_ids) >= 3
   and not exists (select 1 from public.meal_group_posts gp where gp.post_id = any (q.post_ids))
   and not exists (select 1 from public.meal_group_dismissals d where d.user_id = q.user_id and d.anchor_post_id = q.anchor_post_id)
   and not exists (select 1 from public.posts x where x.id = any (q.post_ids) and (x.deleted_at is not null or x.status <> 'ready'))
   and q.push_outcome is null
   and q.push_attempts < 3
   and (q.send_claimed_at is null or q.send_claimed_at < clock_timestamp() - interval '15 minutes')
  order by q.due_at, q.id
  for update of q skip locked
  limit 1;
 if picked is null then return null; end if;
 update public.meal_group_questions q
  set send_claimed_at = clock_timestamp(), updated_at = clock_timestamp()
  where q.id = picked and q.sent_at is null
  returning q.* into r;
 if not found then return null; end if;
 return jsonb_build_object(
  'id', r.id, 'user_id', r.user_id, 'anchor_post_id', r.anchor_post_id,
  'post_ids', to_jsonb(r.post_ids), 'last_photo_at', r.last_photo_at, 'due_at', r.due_at);
end $$;
revoke all on function public.claim_due_meal_group_notification() from public,anon,authenticated;
grant execute on function public.claim_due_meal_group_notification() to service_role;

create or replace function public.release_meal_group_notification_claim(p_id uuid) returns boolean
language plpgsql security definer set search_path=public,pg_temp as $$
declare changed boolean;
begin
 update public.meal_group_questions
  set send_claimed_at = null, updated_at = clock_timestamp()
  where id = p_id and sent_at is null
  returning true into changed;
 return coalesce(changed, false);
end $$;
revoke all on function public.release_meal_group_notification_claim(uuid) from public,anon,authenticated;
grant execute on function public.release_meal_group_notification_claim(uuid) to service_role;

create or replace function public.record_meal_group_push_result(p_id uuid, p_delivered integer, p_no_push boolean default false, p_error_code integer default null)
returns boolean
language plpgsql security definer set search_path=public,pg_temp as $$
declare r public.meal_group_questions%rowtype;
begin
 update public.meal_group_questions q
  set push_attempts = q.push_attempts + 1,
      send_claimed_at = case
        when p_delivered > 0 or p_no_push or q.push_attempts + 1 >= 3 then null
        else q.send_claimed_at
      end,
      updated_at = clock_timestamp(),
      sent_at = case when p_delivered > 0 then clock_timestamp() else q.sent_at end,
      push_outcome = case
        when p_delivered > 0 then null
        when p_no_push or q.push_attempts + 1 >= 3 then coalesce(q.push_outcome, case when p_no_push then 'no_push' else 'failed' end)
        else q.push_outcome
      end
  where q.id = p_id and q.sent_at is null
  returning q.* into r;
 if not found then return false; end if;
 if p_error_code is not null then
  raise log 'meal_group push attempt code=% id=%', p_error_code, p_id;
 end if;
 return true;
end $$;
revoke all on function public.record_meal_group_push_result(uuid, integer, boolean, integer) from public,anon,authenticated;
grant execute on function public.record_meal_group_push_result(uuid, integer, boolean, integer) to service_role;

create or replace function public.read_social_cards_for_posts(p_post_ids uuid[]) returns setof jsonb
language plpgsql stable security definer set search_path=public,pg_temp as $$
begin
 if p_post_ids is null or cardinality(p_post_ids) < 1 or cardinality(p_post_ids) > 80 then
  raise exception 'Invalid social batch' using errcode = '22023';
 end if;
 return query
  select card from unnest(p_post_ids) pid
  cross join lateral (select c from public.read_social_cards(pid, null, null, 1) c limit 1) row(card);
end $$;
revoke all on function public.read_social_cards_for_posts(uuid[]) from public,anon;
grant execute on function public.read_social_cards_for_posts(uuid[]) to authenticated,service_role;

create or replace function public.group_meals(p_post_ids uuid[], p_time_zone text default 'UTC') returns jsonb
language plpgsql security definer set search_path=public,pg_temp as $$
declare gid uuid; existing uuid; n int; r record; pos int := 0; max_m int := public.meal_group_max_members();
 uid uuid := auth.uid(); chain uuid[]; anchor uuid;
begin
 if uid is null then raise exception 'Sign in required' using errcode='42501'; end if;
 if cardinality(p_post_ids) > max_m then raise exception 'Too many photos' using errcode='22023'; end if;
 select count(*) into n from public.meal_group_posts where post_id = any (p_post_ids) and user_id = uid;
 if n = cardinality(p_post_ids) and n >= 2 then
  select group_id into existing from public.meal_group_posts where post_id = any (p_post_ids) and user_id = uid group by group_id having count(*) = n limit 1;
  if existing is not null then return jsonb_build_object('ok', true, 'group_id', existing, 'joined', 0); end if;
 end if;
 if exists(select 1 from public.meal_group_posts where post_id = any (p_post_ids) and user_id = uid) then raise exception 'A photo is already in another meal' using errcode='PT409'; end if;
 perform public.meal_group_can_link(p_post_ids, p_time_zone);
 chain := public.meal_group_sitting(uid, p_post_ids[1], p_time_zone);
 if coalesce(cardinality(chain), 0) >= 1 then
  anchor := chain[1];
  delete from public.meal_group_dismissals where user_id = uid and anchor_post_id = anchor;
 end if;
 insert into public.meal_groups(user_id) values (uid) returning id into gid;
 for r in select p.id from public.posts p where p.id = any (p_post_ids) and p.user_id = uid order by p.eaten_at, p.id loop
  insert into public.meal_group_posts(group_id, post_id, user_id, position) values (gid, r.id, uid, pos); pos := pos + 1;
 end loop;
 return jsonb_build_object('ok', true, 'group_id', gid, 'joined', cardinality(p_post_ids));
end $$;

create or replace function public.join_meal_group(p_group_id uuid, p_post_id uuid, p_time_zone text default 'UTC') returns jsonb
language plpgsql security definer set search_path=public,pg_temp as $$
declare g public.meal_groups; uid uuid := auth.uid(); p record; last record; before_r record; after_r record;
  max_m double precision := public.meal_group_distance_metres(); gap constant interval := interval '30 minutes'; pos int; members int; max_mem int := public.meal_group_max_members();
begin
 if uid is null and auth.role() = 'service_role' then
  select user_id into uid from public.meal_groups where id = p_group_id;
 end if;
 if uid is null then raise exception 'Sign in required' using errcode='42501'; end if;
 select * into g from public.meal_groups where id = p_group_id and user_id = uid for update;
 if not found then raise exception 'Meal unavailable' using errcode='42501'; end if;
 select count(*) into members from public.meal_group_posts where group_id = p_group_id;
 if members >= max_mem then raise exception 'Too many photos' using errcode='22023'; end if;
 if exists(select 1 from public.meal_group_posts where group_id = p_group_id and post_id = p_post_id) then return jsonb_build_object('ok', true, 'group_id', p_group_id, 'joined', 0); end if;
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
 insert into public.meal_group_posts(group_id, post_id, user_id, position) values (p_group_id, p_post_id, uid, pos);
 with ordered as (
  select gp.post_id, row_number() over (order by p2.eaten_at, p2.id) - 1 as new_position
   from public.meal_group_posts gp join public.posts p2 on p2.id = gp.post_id where gp.group_id = p_group_id
 )
 update public.meal_group_posts gp set position = o.new_position from ordered o where gp.group_id = p_group_id and gp.post_id = o.post_id;
 update public.meal_groups set updated_at = clock_timestamp() where id = p_group_id;
 return jsonb_build_object('ok', true, 'group_id', p_group_id, 'joined', 1);
end $$;

create or replace function public.public_meal_group_links(p_post_ids uuid[]) returns jsonb
language sql stable security definer set search_path=public,pg_temp as $$
 select case
  when p_post_ids is null or cardinality(p_post_ids) < 1 or cardinality(p_post_ids) > public.meal_group_max_members()
   then '[]'::jsonb
  else coalesce((
   select jsonb_agg(jsonb_build_object('group_id', g.group_id, 'post_id', g.post_id, 'position', g.position) order by g.group_id, g.position)
    from public.meal_group_posts g
    where g.group_id in (select distinct gp.group_id from public.meal_group_posts gp where gp.post_id = any (p_post_ids))
     and (select count(*) from public.meal_group_posts m where m.group_id = g.group_id) >= 2
     and (select bool_and(p.deleted_at is null and p.status = 'ready' and public.photo_screen_allows(p.id, auth.uid()) and (
          p.visibility = 'everyone' or p.user_id = auth.uid()
          or (auth.uid() is not null and p.visibility = 'followers' and exists(
            select 1 from public.follows f where f.follower_id = auth.uid() and f.followee_id = p.user_id and f.status = 'accepted'))))
         from public.meal_group_posts m join public.posts p on p.id = m.post_id where m.group_id = g.group_id)
  ), '[]'::jsonb)
 end;
$$;

create or replace function public.suggest_meal_group(p_post_id uuid, p_time_zone text default 'UTC') returns jsonb
language plpgsql security definer set search_path=public,pg_temp as $$
declare uid uuid := auth.uid(); enabled boolean; notify_on boolean; chain uuid[]; anchor uuid; existing uuid; last_at timestamptz; worker boolean;
begin
 worker := auth.role() = 'service_role';
 if uid is null then
  if worker then
   select p.user_id into uid from public.posts p where p.id = p_post_id and p.deleted_at is null and p.status = 'ready';
  end if;
 end if;
 if uid is null then raise exception 'Sign in required' using errcode='42501'; end if;
 select p.group_suggestions_enabled, p.group_notify into enabled, notify_on from public.profiles p where p.id = uid;
 if enabled is not true then return jsonb_build_object('ok', true, 'action', 'none'); end if;
 if not exists(select 1 from public.posts p join public.post_locations l on l.post_id = p.id where p.id = p_post_id and p.user_id = uid and p.deleted_at is null and p.status = 'ready') then
  return jsonb_build_object('ok', true, 'action', 'none');
 end if;
 if exists(select 1 from public.meal_group_posts where post_id = p_post_id) then
  if not worker and exists(select 1 from public.meal_group_posts where post_id = p_post_id and auto_join_pending) then
   select gp.group_id into existing from public.meal_group_posts gp where gp.post_id = p_post_id;
   return jsonb_build_object('ok', true, 'action', 'join', 'group_id', existing, 'already_joined', true,
    'post_ids', (select jsonb_agg(gp.post_id order by gp.position) from public.meal_group_posts gp where gp.group_id = existing));
  end if;
  return jsonb_build_object('ok', true, 'action', 'none');
 end if;
 chain := public.meal_group_sitting(uid, p_post_id, p_time_zone);
 if coalesce(cardinality(chain), 0) < 2 then return jsonb_build_object('ok', true, 'action', 'none'); end if;
 anchor := chain[1];
 select gp.group_id into existing from public.meal_group_posts gp where gp.post_id = any (chain) and gp.user_id = uid
  order by gp.position, gp.group_id limit 1;
 if existing is not null then
  if worker then
   begin
    perform public.join_meal_group(existing, p_post_id, p_time_zone);
    update public.meal_group_posts set auto_join_pending = true where post_id = p_post_id and user_id = uid;
   exception when others then
    raise log 'meal_group worker auto-join failed sqlstate=%', SQLSTATE;
    return jsonb_build_object('ok', true, 'action', 'none');
   end;
   update public.meal_group_questions set answered_at = coalesce(answered_at, clock_timestamp()), updated_at = clock_timestamp()
    where user_id = uid and anchor_post_id = anchor;
   return jsonb_build_object('ok', true, 'action', 'join', 'group_id', existing,
    'post_ids', (select jsonb_agg(gp.post_id order by gp.position) from public.meal_group_posts gp where gp.group_id = existing));
  end if;
  return jsonb_build_object('ok', true, 'action', 'join', 'group_id', existing, 'post_ids', (select jsonb_agg(gp.post_id order by gp.position) from public.meal_group_posts gp where gp.group_id = existing));
 end if;
 if coalesce(cardinality(chain), 0) < 3 then return jsonb_build_object('ok', true, 'action', 'none'); end if;
 if exists(select 1 from public.meal_group_dismissals d where d.user_id = uid and d.anchor_post_id = anchor) then
  return jsonb_build_object('ok', true, 'action', 'none');
 end if;
 select max(p.eaten_at) into last_at from public.posts p where p.id = any (chain);
 if worker then
  insert into public.meal_group_questions(user_id, anchor_post_id, post_ids, last_photo_at, due_at)
   values (uid, anchor, chain, last_at, last_at + interval '30 minutes')
   on conflict(user_id, anchor_post_id) do update set post_ids = excluded.post_ids, last_photo_at = excluded.last_photo_at,
    due_at = excluded.due_at, updated_at = clock_timestamp();
 end if;
 return jsonb_build_object('ok', true, 'action', 'suggest', 'anchor_post_id', anchor, 'post_ids', to_jsonb(chain), 'count', cardinality(chain));
end $$;

create or replace function public.owner_mcp_get_meal(p_actor uuid, p_token uuid, p_tool text, p_post uuid) returns jsonb
language plpgsql security definer set search_path=public,pg_temp as $$
declare content jsonb; post jsonb; extra jsonb; gid uuid; rep uuid; members uuid[]; merged_items jsonb; merged_photos jsonb; caption text;
begin
 perform public.owner_mcp_set_context(p_actor, p_token, p_tool);
 if p_post is null then raise exception 'Unavailable' using errcode='22023'; end if;
 select gp.group_id into gid from public.meal_group_posts gp where gp.post_id = p_post;
 if gid is not null then
  select array_agg(gp.post_id order by gp.position) into members from public.meal_group_posts gp where gp.group_id = gid;
  select gp.post_id into rep from public.meal_group_posts gp
   where gp.group_id = gid and public.photo_screen_allows(gp.post_id, p_actor)
   order by gp.position limit 1;
  if rep is null then raise exception 'Unavailable' using errcode = '42501'; end if;
 else rep := p_post; end if;
 content := public.admin_read_content(p_actor, 'meal', null, rep, null, null, 12);
 post := content->'posts'->0;
 if post is null or jsonb_typeof(post) = 'null' then raise exception 'Unavailable' using errcode='42501'; end if;
 if gid is not null then
  select coalesce(jsonb_agg(i order by meal_ord, item_ix), '[]'::jsonb) into merged_items from (
   select x.i, u.ord as meal_ord, row_number() over (partition by u.ord) as item_ix
    from unnest(members) with ordinality as u(member_id, ord)
    cross join lateral jsonb_array_elements(coalesce(public.admin_post_content(u.member_id)->'items', '[]'::jsonb)) x(i)
    where public.photo_screen_allows(u.member_id, p_actor)
  ) z;
  select coalesce(jsonb_agg(ph order by meal_ord, photo_ix), '[]'::jsonb) into merged_photos from (
   select x.ph, u.ord as meal_ord, row_number() over (partition by u.ord) as photo_ix
    from unnest(members) with ordinality as u(member_id, ord)
    cross join lateral jsonb_array_elements(coalesce(public.admin_post_content(u.member_id)->'photos', '[]'::jsonb)) x(ph)
    where public.photo_screen_allows(u.member_id, p_actor)
  ) z;
  select p.caption into caption from public.posts p
   where p.id = any (members) and btrim(p.caption) <> '' and public.photo_screen_allows(p.id, p_actor)
   order by array_position(members, p.id) limit 1;
  post := post || jsonb_build_object('caption', coalesce(caption, post->>'caption'), 'items', merged_items, 'photos', merged_photos,
   'group', jsonb_build_object('id', gid, 'post_ids', to_jsonb(members)));
 end if;
 select jsonb_build_object(
  'comments', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'author', c.author, 'body', c.body, 'message', c.message, 'created_at', c.created_at, 'reverted_at', c.reverted_at) order by c.created_at, c.id) from public.post_comments c where c.post_id = rep), '[]'::jsonb),
  'replies', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'user_id', r.user_id, 'body', r.body, 'created_at', r.created_at) order by r.created_at, r.id) from public.post_replies r where r.post_id = rep), '[]'::jsonb),
  'likes', coalesce((select jsonb_agg(jsonb_build_object('user_id', l.user_id, 'created_at', l.created_at) order by l.created_at, l.user_id) from public.post_likes l where l.post_id = rep), '[]'::jsonb),
  'model_calls', coalesce((select jsonb_agg(jsonb_build_object('id', m.id, 'kind', m.kind, 'started_at', m.started_at, 'duration_ms', m.duration_ms, 'input_tokens', m.input_tokens, 'output_tokens', m.output_tokens, 'model', m.model, 'host', m.host, 'fdc_id', m.fdc_id, 'reference_ref', m.reference_ref, 'error', m.error) order by m.started_at, m.id) from public.model_calls m where m.post_id = rep), '[]'::jsonb)
 ) into extra;
 return post || extra;
end $$;

create or replace function public.owner_mcp_list_meals(p_actor uuid, p_token uuid, p_tool text, p_user uuid default null, p_from timestamptz default null, p_until timestamptz default null, p_visibility text default null, p_status text default null, p_page integer default 1, p_limit integer default 50) returns jsonb
language plpgsql security definer set search_path=public,pg_temp as $$
declare result jsonb; total bigint;
begin
 perform public.owner_mcp_set_context(p_actor, p_token, p_tool);
 if p_limit is null or p_limit < 1 or p_limit > 100 or p_page is null or p_page < 1 or p_page > 100000 then raise exception 'Unavailable' using errcode='22023'; end if;
 if p_from is not null and p_until is not null and p_until < p_from then raise exception 'Unavailable' using errcode='22023'; end if;
 if p_visibility is not null and p_visibility not in ('only_me', 'followers', 'everyone') then raise exception 'Unavailable' using errcode='22023'; end if;
 if p_status is not null and p_status not in ('queued', 'processing', 'needs_input', 'ready', 'failed') then raise exception 'Unavailable' using errcode='22023'; end if;
 if p_user is not null and not exists(select 1 from public.profiles where id = p_user) then raise exception 'Unavailable' using errcode='42501'; end if;
 perform public.admin_record_open(p_actor, p_user, 'meals', null, null);
 select count(*)::bigint into total from public.posts p where p.deleted_at is null and public.photo_screen_allows(p.id, p_actor)
  and (p_user is null or p.user_id = p_user) and (p_from is null or p.eaten_at >= p_from) and (p_until is null or p.eaten_at < p_until)
  and (p_visibility is null or p.visibility = p_visibility) and (p_status is null or p.status = p_status)
  and p.id = coalesce((
   select m.post_id from public.meal_group_posts gp
    join public.meal_group_posts m on m.group_id = gp.group_id
    join public.posts mp on mp.id = m.post_id and mp.deleted_at is null
   where gp.post_id = p.id
    and public.photo_screen_allows(mp.id, p_actor)
    and (p_status is null or mp.status = p_status)
    and (p_from is null or mp.eaten_at >= p_from) and (p_until is null or mp.eaten_at < p_until)
   order by m.position, m.post_id limit 1
  ), p.id);
 select jsonb_build_object('total', total, 'page', p_page, 'limit', p_limit,
  'meals', coalesce((select jsonb_agg(public.admin_post_content(page.id) order by page.eaten_at desc, page.id desc) from (
   select p.id, p.eaten_at from public.posts p where p.deleted_at is null and public.photo_screen_allows(p.id, p_actor)
    and (p_user is null or p.user_id = p_user) and (p_from is null or p.eaten_at >= p_from) and (p_until is null or p.eaten_at < p_until)
    and (p_visibility is null or p.visibility = p_visibility) and (p_status is null or p.status = p_status)
    and p.id = coalesce((
     select m.post_id from public.meal_group_posts gp
      join public.meal_group_posts m on m.group_id = gp.group_id
      join public.posts mp on mp.id = m.post_id and mp.deleted_at is null
     where gp.post_id = p.id
      and public.photo_screen_allows(mp.id, p_actor)
      and (p_status is null or mp.status = p_status)
      and (p_from is null or mp.eaten_at >= p_from) and (p_until is null or mp.eaten_at < p_until)
     order by m.position, m.post_id limit 1
    ), p.id)
   order by p.eaten_at desc, p.id desc limit p_limit offset ((p_page - 1)::bigint * p_limit)
  ) page), '[]'::jsonb)) into result;
 return result;
end $$;

notify pgrst, 'reload schema';
commit;