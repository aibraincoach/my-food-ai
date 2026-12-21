begin;
set local lock_timeout = '1s';
set local statement_timeout = '30s';

-- Remove-photo: block worker re-join via per-post sitting dismissal.
create or replace function public.remove_meal_from_group(p_post_id uuid) returns jsonb
language plpgsql security definer set search_path=public,pg_temp as $$
declare gid uuid; remaining int; uid uuid := auth.uid();
begin
 if uid is null then raise exception 'Sign in required' using errcode='42501'; end if;
 select group_id into gid from public.meal_group_posts where post_id=p_post_id and user_id=uid;
 if gid is null then return jsonb_build_object('ok',true,'group_id',null,'removed',0); end if;
 perform 1 from public.meal_groups where id=gid and user_id=uid for update;
 delete from public.meal_group_posts where group_id=gid and post_id=p_post_id and user_id=uid;
 insert into public.meal_group_dismissals(user_id, anchor_post_id) values (uid, p_post_id) on conflict do nothing;
 with ordered as (
  select gp.post_id,row_number() over (order by p2.eaten_at,p2.id)-1 as new_position
  from public.meal_group_posts gp join public.posts p2 on p2.id=gp.post_id where gp.group_id=gid
 )
 update public.meal_group_posts gp set position=o.new_position from ordered o where gp.group_id=gid and gp.post_id=o.post_id;
 select count(*) into remaining from public.meal_group_posts where group_id=gid;
 if remaining < 2 then
  delete from public.meal_groups where id=gid and user_id=uid;
 else
  update public.meal_groups set updated_at=clock_timestamp() where id=gid and user_id=uid;
 end if;
 return jsonb_build_object('ok',true,'group_id',case when remaining<2 then null else gid end,'removed',1);
end $$;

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
  delete from public.meal_group_dismissals d
   where d.user_id = uid and (d.anchor_post_id = anchor or d.anchor_post_id = any (p_post_ids));
 end if;
 insert into public.meal_groups(user_id) values (uid) returning id into gid;
 for r in select p.id from public.posts p where p.id = any (p_post_ids) and p.user_id = uid order by p.eaten_at, p.id loop
  insert into public.meal_group_posts(group_id, post_id, user_id, position) values (gid, r.id, uid, pos); pos := pos + 1;
 end loop;
 return jsonb_build_object('ok', true, 'group_id', gid, 'joined', cardinality(p_post_ids));
end $$;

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
 if exists(select 1 from public.meal_group_dismissals d where d.user_id = uid and d.anchor_post_id = p_post_id) then
  return jsonb_build_object('ok', true, 'action', 'none');
 end if;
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

-- One admin_post_content read per group member (items + photos).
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
  with member_content as (
   select u.ord, public.admin_post_content(u.member_id) as body
    from unnest(members) with ordinality as u(member_id, ord)
    where public.photo_screen_allows(u.member_id, p_actor)
  )
  select
   coalesce((select jsonb_agg(x.i order by meal_ord, item_ix) from (
     select mc.ord as meal_ord, row_number() over (partition by mc.ord) as item_ix, x.i
      from member_content mc
      cross join lateral jsonb_array_elements(coalesce(mc.body->'items', '[]'::jsonb)) x(i)
    ) s), '[]'::jsonb),
   coalesce((select jsonb_agg(x.ph order by meal_ord, photo_ix) from (
     select mc.ord as meal_ord, row_number() over (partition by mc.ord) as photo_ix, x.ph
      from member_content mc
      cross join lateral jsonb_array_elements(coalesce(mc.body->'photos', '[]'::jsonb)) x(ph)
    ) s), '[]'::jsonb)
  into merged_items, merged_photos;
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

create or replace function public.owner_mcp_get_feed(p_actor uuid,p_token uuid,p_tool text,p_target uuid,p_before timestamptz default null,p_before_id uuid default null,p_limit integer default 20)returns jsonb
language plpgsql security definer set search_path=public,pg_temp as $$
declare content jsonb; filtered jsonb := '[]'::jsonb; fetch_lim int;
  p jsonb; pid uuid; gid uuid; members uuid[]; merged_items jsonb; merged_photos jsonb; caption text; ord int;
begin
 perform public.owner_mcp_set_context(p_actor,p_token,p_tool);
 if p_limit is null or p_limit<1 or p_limit>50 then raise exception 'Unavailable'using errcode='22023';end if;
 fetch_lim:=least(greatest(p_limit*4,20),50);
 content:=public.admin_read_content(p_actor,'feed',p_target,null,p_before,p_before_id,fetch_lim);
 for p, ord in
  select p, ord::int from (
   select p, row_number() over () as ord from jsonb_array_elements(coalesce(content->'posts','[]'::jsonb)) p
   where not exists (
    select 1 from public.meal_group_posts self
     join public.meal_group_posts earlier on earlier.group_id=self.group_id
       and (earlier.position,earlier.post_id)<(self.position,self.post_id)
     join public.posts ep on ep.id=earlier.post_id
    where self.post_id=(p->>'id')::uuid
     and ep.deleted_at is null and ep.status='ready'
   )
   limit p_limit
  ) reps
 loop
  pid := (p->>'id')::uuid;
  select gp.group_id into gid from public.meal_group_posts gp where gp.post_id = pid;
  if gid is not null then
   select array_agg(gp.post_id order by gp.position) into members from public.meal_group_posts gp where gp.group_id = gid;
   select coalesce(jsonb_agg(i order by meal_ord, item_ix), '[]'::jsonb) into merged_items from (
    with member_content as (
     select u.ord, public.admin_post_content(u.member_id) as body
      from unnest(members) with ordinality as u(member_id, ord)
      where public.photo_screen_allows(u.member_id, p_actor)
    )
    select x.i, mc.ord as meal_ord, row_number() over (partition by mc.ord) as item_ix
     from member_content mc
     cross join lateral jsonb_array_elements(coalesce(mc.body->'items', '[]'::jsonb)) x(i)
   ) z;
   select coalesce(jsonb_agg(ph order by meal_ord, photo_ix), '[]'::jsonb) into merged_photos from (
    with member_content as (
     select u.ord, public.admin_post_content(u.member_id) as body
      from unnest(members) with ordinality as u(member_id, ord)
      where public.photo_screen_allows(u.member_id, p_actor)
    )
    select x.ph, mc.ord as meal_ord, row_number() over (partition by mc.ord) as photo_ix
     from member_content mc
     cross join lateral jsonb_array_elements(coalesce(mc.body->'photos', '[]'::jsonb)) x(ph)
   ) z;
   select po.caption into caption from public.posts po
    where po.id = any (members) and btrim(po.caption) <> '' and public.photo_screen_allows(po.id, p_actor)
    order by array_position(members, po.id) limit 1;
   p := p || jsonb_build_object('caption', coalesce(caption, p->>'caption'), 'items', merged_items, 'photos', merged_photos,
    'group', jsonb_build_object('id', gid, 'post_ids', to_jsonb(members)));
  end if;
  filtered := filtered || jsonb_build_array(p);
 end loop;
 return content||jsonb_build_object('posts',coalesce(filtered,'[]'::jsonb));
end$$;

-- Hard purge: drop empty meal_groups (and cascade share links) when the last member row goes.
create or replace function public.meal_group_prune_empty_group() returns trigger
language plpgsql security definer set search_path=public,pg_temp as $$
begin
 if not exists (select 1 from public.meal_group_posts mgp where mgp.group_id = old.group_id) then
  delete from public.meal_groups g where g.id = old.group_id;
 end if;
 return old;
end $$;

drop trigger if exists meal_group_posts_prune_empty on public.meal_group_posts;
create trigger meal_group_posts_prune_empty
 after delete on public.meal_group_posts
 for each row execute function public.meal_group_prune_empty_group();

commit;