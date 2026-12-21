-- #1810 Part 2: owner agent access shows a meal group once. list_meals counts
-- and pages groups as one meal; get_meal resolves any member to the group's
-- first photo and returns every photo's foods with group ids; get_feed drops
-- grouped non-first photos that are on the page with their first photo.
begin;
set local lock_timeout='1s';
set local statement_timeout='5s';

-- Service-only group links for owner tools (the caller has already been
-- authorized and audited by the owner MCP layer).
create or replace function public.owner_meal_group_links(p_post_ids uuid[]) returns jsonb
language sql stable security definer set search_path=public,pg_temp as $$
 select coalesce(jsonb_agg(jsonb_build_object('group_id',g.group_id,'post_id',g.post_id,'position',g.position) order by g.group_id,g.position),'[]'::jsonb)
 from public.meal_group_posts g
 where g.group_id in (select distinct gp.group_id from public.meal_group_posts gp where gp.post_id=any(p_post_ids))
$$;
revoke all on function public.owner_meal_group_links(uuid[]) from public,anon,authenticated,service_role;
grant execute on function public.owner_meal_group_links(uuid[]) to service_role;

create or replace function public.owner_mcp_list_meals(p_actor uuid,p_token uuid,p_tool text,p_user uuid default null,p_from timestamptz default null,p_until timestamptz default null,p_visibility text default null,p_status text default null,p_page integer default 1,p_limit integer default 50)returns jsonb
language plpgsql security definer set search_path=public,pg_temp as $$
declare result jsonb; total bigint;
begin
 perform public.owner_mcp_set_context(p_actor,p_token,p_tool);
 if p_limit is null or p_limit<1 or p_limit>100 or p_page is null or p_page<1 or p_page>100000 then raise exception 'Unavailable'using errcode='22023';end if;
 if p_from is not null and p_until is not null and p_until<p_from then raise exception 'Unavailable'using errcode='22023';end if;
 if p_visibility is not null and p_visibility not in('only_me','followers','everyone')then raise exception 'Unavailable'using errcode='22023';end if;
 if p_status is not null and p_status not in('queued','processing','needs_input','ready','failed')then raise exception 'Unavailable'using errcode='22023';end if;
 if p_user is not null and not exists(select 1 from public.profiles where id=p_user)then raise exception 'Unavailable'using errcode='42501';end if;
 perform public.admin_record_open(p_actor,p_user,'meals',null,null);
 select count(*)::bigint into total from public.posts p where p.deleted_at is null and public.photo_screen_allows(p.id,p_actor)
  and(p_user is null or p.user_id=p_user)and(p_from is null or p.eaten_at>=p_from)and(p_until is null or p.eaten_at<p_until)
  and(p_visibility is null or p.visibility=p_visibility)and(p_status is null or p.status=p_status)
  and not exists (select 1 from public.meal_group_posts gp join public.meal_group_posts rep on rep.group_id=gp.group_id and rep.position=0
   where gp.post_id=p.id and rep.post_id<>p.id);
 select jsonb_build_object('total',total,'page',p_page,'limit',p_limit,
  'meals',coalesce((select jsonb_agg(public.admin_post_content(page.id) order by page.eaten_at desc,page.id desc)from(
   select p.id,p.eaten_at from public.posts p where p.deleted_at is null and public.photo_screen_allows(p.id,p_actor)
    and(p_user is null or p.user_id=p_user)and(p_from is null or p.eaten_at>=p_from)and(p_until is null or p.eaten_at<p_until)
    and(p_visibility is null or p.visibility=p_visibility)and(p_status is null or p.status=p_status)
    and not exists (select 1 from public.meal_group_posts gp join public.meal_group_posts rep on rep.group_id=gp.group_id and rep.position=0
     where gp.post_id=p.id and rep.post_id<>p.id)
   order by p.eaten_at desc,p.id desc limit p_limit offset((p_page-1)::bigint*p_limit)
  )page),'[]'::jsonb))into result;
 return result;
end$$;
revoke all on function public.owner_mcp_list_meals(uuid,uuid,text,uuid,timestamptz,timestamptz,text,text,integer,integer)from public,anon,authenticated,service_role;
grant execute on function public.owner_mcp_list_meals(uuid,uuid,text,uuid,timestamptz,timestamptz,text,text,integer,integer)to service_role;

create or replace function public.owner_mcp_get_meal(p_actor uuid,p_token uuid,p_tool text,p_post uuid)returns jsonb
language plpgsql security definer set search_path=public,pg_temp as $$
declare content jsonb; post jsonb; extra jsonb; gid uuid; rep uuid; members uuid[]; merged_items jsonb; merged_photos jsonb; caption text;
begin
 perform public.owner_mcp_set_context(p_actor,p_token,p_tool);
 if p_post is null then raise exception 'Unavailable'using errcode='22023';end if;
 select gp.group_id into gid from public.meal_group_posts gp where gp.post_id=p_post;
 if gid is not null then
  select rep.post_id into rep from public.meal_group_posts rep where rep.group_id=gid and rep.position=0;
  select array_agg(gp.post_id order by gp.position) into members from public.meal_group_posts gp where gp.group_id=gid;
 else rep:=p_post; end if;
 content:=public.admin_read_content(p_actor,'meal',null,rep,null,null,12);
 post:=content->'posts'->0;
 if post is null or jsonb_typeof(post)='null' then raise exception 'Unavailable'using errcode='42501';end if;
 if gid is not null then
  select coalesce(jsonb_agg(i order by ord),'[]'::jsonb) into merged_items from (
   select x.i, row_number() over () ord from unnest(members) m cross join lateral jsonb_array_elements(coalesce(public.admin_post_content(m)->'items','[]'::jsonb)) x(i)
  ) z;
  select coalesce(jsonb_agg(ph order by ord),'[]'::jsonb) into merged_photos from (
   select x.ph, row_number() over () ord from unnest(members) m cross join lateral jsonb_array_elements(coalesce(public.admin_post_content(m)->'photos','[]'::jsonb)) x(ph)
  ) z;
  select p.caption into caption from public.posts p where p.id=any(members) and btrim(p.caption)<>'' order by array_position(members,p.id) limit 1;
  post:=post||jsonb_build_object('caption',coalesce(caption,post->>'caption'),'items',merged_items,'photos',merged_photos,
   'group',jsonb_build_object('id',gid,'post_ids',to_jsonb(members)));
 end if;
 select jsonb_build_object(
  'comments',coalesce((select jsonb_agg(jsonb_build_object('id',c.id,'author',c.author,'body',c.body,'message',c.message,'created_at',c.created_at,'reverted_at',c.reverted_at)order by c.created_at,c.id)from public.post_comments c where c.post_id=rep),'[]'::jsonb),
  'replies',coalesce((select jsonb_agg(jsonb_build_object('id',r.id,'user_id',r.user_id,'body',r.body,'created_at',r.created_at)order by r.created_at,r.id)from public.post_replies r where r.post_id=rep),'[]'::jsonb),
  'likes',coalesce((select jsonb_agg(jsonb_build_object('user_id',l.user_id,'created_at',l.created_at)order by l.created_at,l.user_id)from public.post_likes l where l.post_id=rep),'[]'::jsonb),
  'model_calls',coalesce((select jsonb_agg(jsonb_build_object('id',m.id,'kind',m.kind,'started_at',m.started_at,'duration_ms',m.duration_ms,'input_tokens',m.input_tokens,'output_tokens',m.output_tokens,'model',m.model,'host',m.host,'fdc_id',m.fdc_id,'reference_ref',m.reference_ref,'error',m.error)order by m.started_at,m.id)from public.model_calls m where m.post_id=rep),'[]'::jsonb)
 )into extra;
 return post||extra;
end$$;
revoke all on function public.owner_mcp_get_meal(uuid,uuid,text,uuid)from public,anon,authenticated,service_role;
grant execute on function public.owner_mcp_get_meal(uuid,uuid,text,uuid)to service_role;

create or replace function public.owner_mcp_get_feed(p_actor uuid,p_token uuid,p_tool text,p_target uuid,p_before timestamptz default null,p_before_id uuid default null,p_limit integer default 20)returns jsonb
language plpgsql security definer set search_path=public,pg_temp as $$
declare content jsonb; filtered jsonb;
begin
 perform public.owner_mcp_set_context(p_actor,p_token,p_tool);
 if p_limit is null or p_limit<1 or p_limit>50 then raise exception 'Unavailable'using errcode='22023';end if;
 content:=public.admin_read_content(p_actor,'feed',p_target,null,p_before,p_before_id,p_limit);
 select coalesce(jsonb_agg(p order by ord),'[]'::jsonb) into filtered from jsonb_array_elements(coalesce(content->'posts','[]'::jsonb)) with ordinality t(p,ord)
  where not exists (
   select 1 from public.meal_group_posts gp join public.meal_group_posts rep on rep.group_id=gp.group_id and rep.position=0
   where gp.post_id=(p->>'id')::uuid and rep.post_id<>gp.post_id
    and exists(select 1 from jsonb_array_elements(content->'posts') q where q->>'id'=rep.post_id::text));
 return content||jsonb_build_object('posts',filtered);
end$$;
revoke all on function public.owner_mcp_get_feed(uuid,uuid,text,uuid,timestamptz,uuid,integer)from public,anon,authenticated,service_role;
grant execute on function public.owner_mcp_get_feed(uuid,uuid,text,uuid,timestamptz,uuid,integer)to service_role;

notify pgrst,'reload schema';
commit;
