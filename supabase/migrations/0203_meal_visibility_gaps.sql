-- #1974, #1967, #1972, #1973: other people see only the meals, threads and group members they may open.
begin;
set local lock_timeout = '1s';
set local statement_timeout = '30s';

-- #1967: only the owner sees a meal that isn't finished. Likes, replies, their counts and photos all ask this function.
CREATE OR REPLACE FUNCTION public.can_view_post(p_post_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  select auth.uid() is not null and exists(
    select 1 from public.posts p where p.id=p_post_id and p.deleted_at is null and public.photo_screen_allows(p.id,auth.uid())
      and (p.user_id=auth.uid() or (p.status='ready' and (p.visibility='everyone'
        or (p.visibility='followers' and exists(
          select 1 from public.follows f where f.follower_id=auth.uid()
            and f.followee_id=p.user_id and f.status='accepted')))))
  )
$function$;

-- #1973: the signed-out count leaves out a meal the photo check holds, as social_counts does for people signed in.
CREATE OR REPLACE FUNCTION public.read_public_profile_person(p_handle text)
 RETURNS TABLE(handle text, avatar_url text, followers bigint, following bigint, meals bigint, follow_state text, display_name text, example boolean)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  select p.handle,case when p.avatar_media_id is null then null
    else '/a/'||p.avatar_media_id::text||'_'||p.avatar_secret||'.webp' end,
    (select count(*) from public.follows f where f.followee_id=p.id and f.status='accepted'),
    (select count(*) from public.follows f where f.follower_id=p.id and f.status='accepted'),
    (select count(*) from public.posts m where m.user_id=p.id and m.status='ready'
      and m.deleted_at is null and m.visibility='everyone' and public.photo_screen_allows(m.id,null)),
    null::text,p.display_name,public.is_official_example_account(p.id)
  from public.profiles p where p.id=public.resolve_social_handle(p_handle)
$function$;

CREATE OR REPLACE FUNCTION public.social_counts(p_handle text)
 RETURNS TABLE(followers bigint, following bigint, meals bigint)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare person uuid; follows_person boolean;
begin
  if public.joined_uid() is null then return;end if;
  person:=public.resolve_social_handle(p_handle);
  if person is null then return;end if;
  -- can_view_post's rule, with the follow read once: one call per meal took 0.2 s for 1,000 meals.
  follows_person:=exists(select 1 from public.follows f where f.follower_id=auth.uid() and f.followee_id=person and f.status='accepted');
  return query select
    (select count(*) from public.follows f where f.followee_id=person and f.status='accepted'),
    (select count(*) from public.follows f where f.follower_id=person and f.status='accepted'),
    (select count(*) from public.posts meal where meal.user_id=person and meal.deleted_at is null and meal.status='ready'
      and (person=auth.uid() or ((meal.visibility='everyone' or (meal.visibility='followers' and follows_person))
        and public.photo_screen_allows(meal.id,auth.uid()))));
end $function$;

CREATE OR REPLACE FUNCTION public.owner_mcp_get_meal(p_actor uuid, p_token uuid, p_tool text, p_post uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare content jsonb; post jsonb; extra jsonb; gid uuid; rep uuid; members uuid[]; merged_items jsonb; merged_photos jsonb; caption text;
begin
 perform public.owner_mcp_set_context(p_actor, p_token, p_tool);
 if p_post is null then raise exception 'Unavailable' using errcode='22023'; end if;
 select gp.group_id into gid from public.meal_group_posts gp where gp.post_id = p_post;
 if gid is not null then
  select array_agg(gp.post_id order by gp.position,gp.post_id) into members from public.meal_group_posts gp
   where gp.group_id = gid and public.photo_screen_allows(gp.post_id, p_actor);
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
   coalesce((select jsonb_agg(i order by meal_ord, item_ix) from (
     select mc.ord as meal_ord, row_number() over (partition by mc.ord) as item_ix, x.i as i
      from member_content mc
      cross join lateral jsonb_array_elements(coalesce(mc.body->'items', '[]'::jsonb)) x(i)
    ) s), '[]'::jsonb),
   coalesce((select jsonb_agg(ph order by meal_ord, photo_ix) from (
     select mc.ord as meal_ord, row_number() over (partition by mc.ord) as photo_ix, x.ph as ph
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
end $function$;

CREATE OR REPLACE FUNCTION public.owner_mcp_get_feed(p_actor uuid, p_token uuid, p_tool text, p_target uuid, p_before timestamp with time zone DEFAULT NULL::timestamp with time zone, p_before_id uuid DEFAULT NULL::uuid, p_limit integer DEFAULT 20)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare content jsonb; filtered jsonb := '[]'::jsonb; fetch_lim int;
  p jsonb; pid uuid; gid uuid; members uuid[]; merged_items jsonb; merged_photos jsonb; caption text; ord int;
begin
 perform public.owner_mcp_set_context(p_actor,p_token,p_tool);
 if p_limit is null or p_limit<1 or p_limit>50 then raise exception 'Unavailable'using errcode='22023';end if;
 fetch_lim:=least(greatest(p_limit*4,20),50);
 content:=public.admin_read_content(p_actor,'feed',p_target,null,p_before,p_before_id,fetch_lim);
 for p, ord in
  select post_el, rep_ord::int from (
   select elem as post_el, row_number() over () as rep_ord from jsonb_array_elements(coalesce(content->'posts','[]'::jsonb)) elem
   where not exists (
    select 1 from public.meal_group_posts self
     join public.meal_group_posts earlier on earlier.group_id=self.group_id
       and (earlier.position,earlier.post_id)<(self.position,self.post_id)
     join public.posts ep on ep.id=earlier.post_id
    where self.post_id=(elem->>'id')::uuid
     and ep.deleted_at is null and ep.status='ready'
     and public.photo_screen_allows(ep.id, p_actor)
   )
   limit p_limit + 1
  ) reps
 loop
  pid := (p->>'id')::uuid;
  select gp.group_id into gid from public.meal_group_posts gp where gp.post_id = pid;
  if gid is not null then
   select array_agg(gp.post_id order by gp.position,gp.post_id) into members from public.meal_group_posts gp
   where gp.group_id = gid and public.photo_screen_allows(gp.post_id, p_actor);
   with member_content as (
    select u.ord, public.admin_post_content(u.member_id) as body
     from unnest(members) with ordinality as u(member_id, ord)
     where public.photo_screen_allows(u.member_id, p_actor)
   )
   select
    coalesce((select jsonb_agg(i order by meal_ord, item_ix) from (
      select mc.ord as meal_ord, row_number() over (partition by mc.ord) as item_ix, x.i as i
       from member_content mc
       cross join lateral jsonb_array_elements(coalesce(mc.body->'items', '[]'::jsonb)) x(i)
     ) s), '[]'::jsonb),
    coalesce((select jsonb_agg(ph order by meal_ord, photo_ix) from (
      select mc.ord as meal_ord, row_number() over (partition by mc.ord) as photo_ix, x.ph as ph
       from member_content mc
       cross join lateral jsonb_array_elements(coalesce(mc.body->'photos', '[]'::jsonb)) x(ph)
     ) s), '[]'::jsonb)
   into merged_items, merged_photos;
   select po.caption into caption from public.posts po
    where po.id = any (members) and btrim(po.caption) <> '' and public.photo_screen_allows(po.id, p_actor)
    order by array_position(members, po.id) limit 1;
   p := p || jsonb_build_object('caption', coalesce(caption, p->>'caption'), 'items', merged_items, 'photos', merged_photos,
    'group', jsonb_build_object('id', gid, 'post_ids', to_jsonb(members)));
  end if;
  filtered := filtered || jsonb_build_array(p);
 end loop;
 return jsonb_build_object('person', content->'person', 'posts', coalesce(filtered, '[]'::jsonb));
end$function$;

-- #1966: signed out, the owner test is null and bool_and skips nulls; count it as not allowed.
CREATE OR REPLACE FUNCTION public.public_meal_group_links(p_post_ids uuid[])
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
 select case
  when p_post_ids is null or cardinality(p_post_ids) < 1 or cardinality(p_post_ids) > public.meal_group_max_members()
   then '[]'::jsonb
  else coalesce((
   select jsonb_agg(jsonb_build_object('group_id', g.group_id, 'post_id', g.post_id, 'position', g.position) order by g.group_id, g.position)
    from public.meal_group_posts g
    where g.group_id in (select distinct gp.group_id from public.meal_group_posts gp where gp.post_id = any (p_post_ids))
     and (select count(*) from public.meal_group_posts m where m.group_id = g.group_id) >= 2
     and (select bool_and(coalesce(p.deleted_at is null and p.status = 'ready' and public.photo_screen_allows(p.id, auth.uid()) and (
          p.visibility = 'everyone' or p.user_id = auth.uid()
          or (auth.uid() is not null and p.visibility = 'followers' and exists(
            select 1 from public.follows f where f.follower_id = auth.uid() and f.followee_id = p.user_id and f.status = 'accepted'))), false))
         from public.meal_group_posts m join public.posts p on p.id = m.post_id where m.group_id = g.group_id)
  ), '[]'::jsonb)
 end;
$function$;

-- #1973: nothing uses the lookup from an account id to a username.
drop function if exists public.social_profiles(uuid[]);

-- #88 follow-up: temporary tables are searched last in every definer function.
alter function public.meal_prior_candidates(uuid) set search_path = public, extensions, pg_temp;
alter function public.rebuild_post_search() set search_path = public, pg_temp;
alter function public.set_identify_provider(text) set search_path = public, pg_temp;

notify pgrst, 'reload schema';
commit;
