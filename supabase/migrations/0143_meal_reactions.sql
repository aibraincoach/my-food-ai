-- Social reactions are separate from the private analysis thread.
begin;
set local lock_timeout = '1s';
set local statement_timeout = '5s';

create table public.meal_likes (
  post_id uuid not null references public.posts(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (post_id, user_id)
);
create index meal_likes_user on public.meal_likes(user_id);
create index meal_likes_recent on public.meal_likes(post_id, created_at desc);

create table public.meal_comments (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null references public.posts(id) on delete cascade,
  author_id uuid not null references auth.users(id) on delete cascade,
  body text not null check (char_length(btrim(body)) between 1 and 500 and char_length(body) <= 500),
  created_at timestamptz not null default now(),
  deleted_at timestamptz,
  deleted_by uuid references auth.users(id) on delete set null,
  screen_status text not null default 'pending' check (screen_status in ('pending','allowed','blocked')),
  screen_model text,
  screened_at timestamptz
);
create index meal_comments_author on public.meal_comments(author_id);
create index meal_comments_page on public.meal_comments(post_id, created_at desc, id desc) where deleted_at is null;

alter table public.meal_likes enable row level security;
alter table public.meal_comments enable row level security;
revoke all on public.meal_likes, public.meal_comments from public, anon, authenticated;

create function public.meal_reaction_visible(p_post_id uuid) returns boolean
language sql stable security definer set search_path=public,pg_temp as $$
  select case when public.joined_uid() is not null then public.can_view_post(p_post_id)
    else exists(select 1 from public.read_public_meals(array[p_post_id])) end
$$;
revoke all on function public.meal_reaction_visible(uuid) from public, anon, authenticated;
create policy meal_likes_visible on public.meal_likes for select using (
  public.meal_reaction_visible(post_id)
);
create policy meal_comments_visible on public.meal_comments for select using (
  deleted_at is null and public.meal_reaction_visible(post_id) and (
    screen_status='allowed' or author_id=auth.uid() or
    (screen_status='pending' and exists(select 1 from public.posts p where p.id=post_id and p.user_id=auth.uid()))
  )
);

-- Reuse the existing capped-call ledger and its pruning. These routes use minute buckets.
alter table public.user_call_hits drop constraint user_call_hits_route_check;
alter table public.user_call_hits add constraint user_call_hits_route_check check (
  route in ('label','transcribe','fdc_search','fdc_barcode','post','correct','drink_identify','model','cancel','meal_like','meal_comment')
);
create function public.hit_meal_reaction_cap(p_actor uuid,p_route text) returns void
language plpgsql security definer set search_path=public,pg_temp as $$
declare
  likes_per_minute constant integer := 60;
  comments_per_minute constant integer := 20;
  max_hits integer;
  seen integer;
begin
  max_hits:=case p_route when 'meal_like' then likes_per_minute when 'meal_comment' then comments_per_minute end;
  if max_hits is null then raise exception 'Invalid reaction route' using errcode='22023'; end if;
  insert into public.user_call_hits(user_id,route,hour,hits)
  values(p_actor,p_route,date_trunc('minute',clock_timestamp()),1)
  on conflict(user_id,route,hour) do update set hits=public.user_call_hits.hits+1
  returning hits into seen;
  if seen>max_hits then raise exception 'Too many reactions' using errcode='PT429'; end if;
  delete from public.user_call_hits
  where user_id=p_actor and route=p_route and hour in (
    select hour from public.user_call_hits
    where user_id=p_actor and route=p_route and hour<clock_timestamp()-interval '1 day'
    order by hour limit 20
  );
end $$;
revoke all on function public.hit_meal_reaction_cap(uuid,text) from public, anon, authenticated;

create function public.set_meal_like(p_post_id uuid,p_liked boolean) returns boolean
language plpgsql security definer set search_path=public,pg_temp as $$
declare actor uuid:=public.joined_uid();
begin
  if p_liked is null then raise exception 'Invalid like' using errcode='22023'; end if;
  if actor is null or not public.can_view_post(p_post_id) then
    raise exception 'Meal unavailable' using errcode='42501';
  end if;
  perform public.hit_meal_reaction_cap(actor,'meal_like');
  if p_liked then
    insert into public.meal_likes(post_id,user_id) values(p_post_id,actor) on conflict do nothing;
  else
    delete from public.meal_likes where post_id=p_post_id and user_id=actor;
  end if;
  return p_liked;
end $$;

create function public.add_meal_comment(p_post_id uuid,p_body text) returns uuid
language plpgsql security definer set search_path=public,pg_temp as $$
declare actor uuid:=public.joined_uid();
  comment_limit constant integer := 500;
  written_id uuid;
begin
  if actor is null then raise exception 'Meal unavailable' using errcode='42501'; end if;
  if p_body is null or char_length(p_body)>500 or p_body !~ '[^[:space:]]' then
    raise exception 'Invalid comment body' using errcode='22023';
  end if;
  -- Serialize the per-meal cap and exclude a concurrent visibility update.
  perform 1 from public.posts where id=p_post_id for no key update;
  if not found or not public.can_view_post(p_post_id) then
    raise exception 'Meal unavailable' using errcode='42501';
  end if;
  perform public.hit_meal_reaction_cap(actor,'meal_comment');
  if (select count(*) from public.meal_comments where post_id=p_post_id and deleted_at is null)>=comment_limit then
    raise exception 'Meal comment limit reached' using errcode='PT409';
  end if;
  insert into public.meal_comments(post_id,author_id,body) values(p_post_id,actor,btrim(p_body)) returning id into written_id;
  -- Null post_id keeps the normal retry/failure path from mutating meal analysis.
  insert into public.jobs(post_id,kind,payload)
  values(null,'screen_meal_comment',jsonb_build_object('comment_id',written_id));
  return written_id;
end $$;

create function public.delete_meal_comment(p_comment_id uuid) returns boolean
language plpgsql security definer set search_path=public,pg_temp as $$
declare actor uuid:=public.joined_uid();
begin
  if actor is null then return false; end if;
  update public.meal_comments c set deleted_at=now(),deleted_by=actor
  from public.posts p
  where c.id=p_comment_id and p.id=c.post_id and c.deleted_at is null
    and public.can_view_post(p.id) and actor in (c.author_id,p.user_id);
  return found;
end $$;

create function public.read_meal_reactions(p_post_id uuid,p_before_at timestamptz default null,p_before_id uuid default null,p_limit integer default 30)
returns jsonb language plpgsql stable security definer set search_path=public,pg_temp as $$
declare actor uuid:=public.joined_uid();
begin
  if p_limit is null or p_limit not between 1 and 50 or (p_before_at is null)<>(p_before_id is null) then
    raise exception 'Invalid comment page' using errcode='22023';
  end if;
  if not public.meal_reaction_visible(p_post_id) then return null; end if;
  return jsonb_build_object(
    'like_count',(select count(*) from public.meal_likes where post_id=p_post_id),
    'liked_by_me',exists(select 1 from public.meal_likes where post_id=p_post_id and user_id=actor),
    'comment_count',(select count(*) from public.meal_comments where post_id=p_post_id and deleted_at is null and screen_status='allowed'),
    'comments',coalesce((select jsonb_agg(to_jsonb(page) order by page.created_at desc,page.id desc)
      from (select c.id,c.created_at,author.handle,c.screen_status,
        case when c.screen_status='blocked' then null else c.body end as body,
        coalesce(actor in (c.author_id,p.user_id),false) as can_delete
      from public.meal_comments c
      join public.posts p on p.id=c.post_id
      left join public.profiles author on author.id=c.author_id
      where c.post_id=p_post_id and c.deleted_at is null
        and (c.screen_status='allowed' or c.author_id=actor or (c.screen_status='pending' and p.user_id=actor))
        and (p_before_at is null or (c.created_at,c.id)<(p_before_at,p_before_id))
      order by c.created_at desc,c.id desc limit p_limit) page),'[]'::jsonb)
  );
end $$;

create function public.read_my_meal_reaction_activity(p_limit integer default 30) returns jsonb
language plpgsql stable security definer set search_path=public,pg_temp as $$
declare actor uuid:=public.joined_uid();
begin
  if actor is null then raise exception 'Joined account required' using errcode='42501'; end if;
  if p_limit is null or p_limit not between 1 and 50 then raise exception 'Invalid activity limit' using errcode='22023'; end if;
  return coalesce((select jsonb_agg(to_jsonb(activity) order by activity.created_at desc,activity.post_id,activity.actor_id,activity.kind,activity.comment_id)
    from (select * from (
      select l.post_id,l.user_id as actor_id,l.created_at,'like'::text as kind,null::uuid as comment_id
      from public.meal_likes l join public.posts p on p.id=l.post_id
      where p.user_id=actor and p.deleted_at is null and l.user_id<>actor
      union all
      select c.post_id,c.author_id,c.created_at,'comment',c.id
      from public.meal_comments c join public.posts p on p.id=c.post_id
      where p.user_id=actor and p.deleted_at is null and c.author_id<>actor and c.deleted_at is null and c.screen_status='allowed'
    ) merged order by created_at desc,post_id,actor_id,kind,comment_id limit p_limit) activity),'[]'::jsonb);
end $$;

revoke all on function public.set_meal_like(uuid,boolean),public.add_meal_comment(uuid,text),public.delete_meal_comment(uuid),
  public.read_my_meal_reaction_activity(integer),public.read_meal_reactions(uuid,timestamptz,uuid,integer) from public,anon,authenticated;
grant execute on function public.set_meal_like(uuid,boolean),public.add_meal_comment(uuid,text),public.delete_meal_comment(uuid),
  public.read_my_meal_reaction_activity(integer) to authenticated;
grant execute on function public.read_meal_reactions(uuid,timestamptz,uuid,integer) to anon,authenticated;
grant select on public.meal_comments to service_role;
grant update(screen_status,screen_model,screened_at) on public.meal_comments to service_role;

alter table public.model_calls drop constraint model_calls_kind_check;
alter table public.model_calls add constraint model_calls_kind_check check (
  kind in ('sam','spark_identify','spark_correct','spark_same_meal','spark_search','fdc','transcribe',
    'spark_label','spark_remainder','mext','meal_comment_screen')
);
notify pgrst,'reload schema';
commit;
