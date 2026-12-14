begin;
set local lock_timeout='1s';
set local statement_timeout='5s';

-- Reuse account-level hourly admission without changing any existing limits.
alter table public.user_call_hits drop constraint user_call_hits_route_check;
alter table public.user_call_hits add constraint user_call_hits_route_check
 check(route in('label','transcribe','fdc_search','fdc_barcode','post','correct','drink_identify','model','cancel','social_write'));
create or replace function public.user_hit(p_user_id uuid,p_route text)returns boolean
language plpgsql security definer set search_path=public,pg_temp as $$
declare v_limit integer;v_hits integer;
begin
 if public.is_anonymous_user(p_user_id)then
  v_limit:=case p_route when 'post'then 1 when 'model'then 8 when 'label'then 1
   when 'transcribe'then 1 when 'fdc_search'then 10 when 'fdc_barcode'then 2
   when 'correct'then 0 when 'drink_identify'then 0 when 'cancel'then 8 when 'social_write'then 0 end;
  if v_limit is null then raise exception 'Unknown call route' using errcode='22023';end if;
  perform pg_advisory_xact_lock(hashtextextended('anonymous-call:'||p_user_id::text||':'||p_route,0));
  select coalesce(sum(hits),0)into v_hits from public.user_call_hits where user_id=p_user_id and route=p_route;
  if v_hits>=v_limit then return false;end if;
  insert into public.user_call_hits(user_id,route,hour,hits)values(p_user_id,p_route,'epoch',1)
   on conflict(user_id,route,hour)do update set hits=public.user_call_hits.hits+1;
  return true;
 end if;
 if p_route in('model','cancel')then return true;end if;
 v_limit:=case p_route when 'label'then 30 when 'transcribe'then 60
  when 'fdc_search'then 300 when 'fdc_barcode'then 120
  when 'post'then 40 when 'correct'then 100 when 'drink_identify'then 120 when 'social_write'then 100 end;
 if v_limit is null then raise exception 'Unknown call route' using errcode='22023';end if;
 insert into public.user_call_hits(user_id,route,hour,hits)
 values(p_user_id,p_route,date_trunc('hour',clock_timestamp()),1)
 on conflict(user_id,route,hour)do update set hits=public.user_call_hits.hits+1
 returning hits into v_hits;
 delete from public.user_call_hits where user_id=p_user_id and hour<clock_timestamp()-interval '1 day';
 return v_hits<=v_limit;
end$$;
revoke all on function public.user_hit(uuid,text)from public,anon,authenticated;
grant execute on function public.user_hit(uuid,text)to service_role;

create table public.post_likes (
  post_id uuid not null references public.posts(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key(post_id,user_id)
);
create table public.post_replies (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null references public.posts(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  body text not null check (char_length(body) between 1 and 1000 and body ~ '[^[:space:]]'),
  created_at timestamptz not null default now(),
  deleted_at timestamptz
);
create index post_likes_user on public.post_likes(user_id);
create index post_replies_user on public.post_replies(user_id);
create index post_replies_post_order on public.post_replies(post_id,created_at,id);

alter table public.post_likes enable row level security;
alter table public.post_replies enable row level security;
revoke all on public.post_likes,public.post_replies from public,anon,authenticated;
grant select on public.post_likes,public.post_replies to authenticated;
create policy post_likes_own_visible on public.post_likes for select to authenticated
 using (user_id=auth.uid() and public.can_view_post(post_id));
create policy post_replies_visible on public.post_replies for select to authenticated
 using (deleted_at is null and public.can_view_post(post_id));

-- Only the functions write, so clients cannot bypass the account limiter or
-- create rows as a different account. Authors can undo their own interactions
-- even after they lose access to the meal.
create function public.set_meal_like(p_post_id uuid,p_liked boolean) returns boolean
language plpgsql security definer set search_path=public,pg_temp as $$
declare actor uuid:=public.joined_uid();
begin
 if actor is null or (p_liked and not public.can_view_post(p_post_id)) then
  raise exception 'Meal unavailable' using errcode='42501';
 end if;
 if p_liked is null then raise exception 'Invalid like' using errcode='22023';end if;
 if not public.user_hit(actor,'social_write') then
  raise exception 'Too many social writes' using errcode='PT429';
 end if;
 if p_liked then
  insert into public.post_likes(post_id,user_id)values(p_post_id,actor)
  on conflict(post_id,user_id) do nothing;
 else
  delete from public.post_likes where post_id=p_post_id and user_id=actor;
 end if;
 return p_liked;
end $$;

create function public.add_meal_reply(p_post_id uuid,p_body text) returns uuid
language plpgsql security definer set search_path=public,pg_temp as $$
declare actor uuid:=public.joined_uid(); reply uuid;
begin
 if actor is null or not public.can_view_post(p_post_id) then
  raise exception 'Meal unavailable' using errcode='42501';
 end if;
 if p_body is null or char_length(p_body) not between 1 and 1000 or p_body !~ '[^[:space:]]' then
  raise exception 'Invalid comment' using errcode='22023';
 end if;
 if not public.user_hit(actor,'social_write') then
  raise exception 'Too many social writes' using errcode='PT429';
 end if;
 insert into public.post_replies(post_id,user_id,body) values(p_post_id,actor,p_body) returning id into reply;
 return reply;
end $$;

create function public.delete_meal_reply(p_post_id uuid,p_reply_id uuid) returns boolean
language plpgsql security definer set search_path=public,pg_temp as $$
declare actor uuid:=public.joined_uid();
begin
 if actor is null then raise exception 'Authentication required' using errcode='42501';end if;
 if not public.user_hit(actor,'social_write') then
  raise exception 'Too many social writes' using errcode='PT429';
 end if;
 update public.post_replies r set deleted_at=now()
 where r.id=p_reply_id and r.post_id=p_post_id and r.deleted_at is null
   and (r.user_id=actor or exists(select 1 from public.posts p where p.id=r.post_id and p.user_id=actor));
 return found;
end $$;

create function public.read_meal_replies(p_post_id uuid,p_after_at timestamptz,p_after_id uuid,p_limit integer)
returns table(id uuid,handle text,body text,created_at timestamptz,can_delete boolean)
language plpgsql stable security definer set search_path=public,pg_temp as $$
declare actor uuid:=public.joined_uid();
begin
 if actor is null or not public.can_view_post(p_post_id) then
  raise exception 'Meal unavailable' using errcode='42501';
 end if;
 if p_limit is null or p_limit not between 1 and 51 or (p_after_at is null)<>(p_after_id is null) then
  raise exception 'Invalid comment page' using errcode='22023';
 end if;
 return query select r.id,profile.handle,r.body,r.created_at,(r.user_id=actor or p.user_id=actor)
 from public.post_replies r join public.posts p on p.id=r.post_id
 join public.profiles profile on profile.id=r.user_id
 where r.post_id=p_post_id and r.deleted_at is null
   and (p_after_at is null or (r.created_at,r.id)>(p_after_at,p_after_id))
 order by r.created_at,r.id limit p_limit;
end $$;

create function public.read_meal_engagement(p_post_ids uuid[])
returns table(post_id uuid,like_count bigint,comment_count bigint,liked_by_me boolean,follow_state text)
language plpgsql stable security definer set search_path=public,pg_temp as $$
declare actor uuid:=public.joined_uid();
begin
 if p_post_ids is null or cardinality(p_post_ids)>50 or array_position(p_post_ids,null) is not null
    or (actor is null and cardinality(p_post_ids)>20) then
  raise exception 'Invalid meal page' using errcode='22023';
 end if;
 return query with visible as materialized (
  select p.id,p.user_id from public.posts p where actor is not null and p.id=any(p_post_ids) and public.can_view_post(p.id)
  union all
  select (card->>'id')::uuid,null::uuid from public.read_public_meals(
   case when actor is null then p_post_ids else '{}'::uuid[] end
  ) as card
 ), likes as (
  select l.post_id,count(*) as total,bool_or(l.user_id=actor) as mine
  from public.post_likes l join visible v on v.id=l.post_id group by l.post_id
 ), replies as (
  select r.post_id,count(*) as total
  from public.post_replies r join visible v on v.id=r.post_id where r.deleted_at is null group by r.post_id
 )
 select v.id,coalesce(l.total,0),coalesce(r.total,0),coalesce(l.mine,false),
   case when v.user_id=actor then 'self' else coalesce(f.status,'none') end
 from visible v left join likes l on l.post_id=v.id left join replies r on r.post_id=v.id
 left join public.follows f on f.follower_id=actor and f.followee_id=v.user_id;
end $$;

-- Bell rows are projected from owner-scoped live engagement, grouping likes
-- per meal within the last 90 days and excluding the owner's own interactions.
create function public.read_meal_activity()
returns table(kind text,post_id uuid,reply_id uuid,actor_handle text,occurred_at timestamptz,other_likes bigint,reply_body text)
language sql stable security definer set search_path=public,pg_temp as $$
 with own as materialized (
  select p.id,p.user_id from public.posts p where p.user_id=public.joined_uid() and p.deleted_at is null
 ), ranked_likes as (
  select l.post_id,l.created_at,pr.handle,
    row_number() over(partition by l.post_id order by l.created_at desc,l.user_id) as rank,
    count(*) over(partition by l.post_id)-1 as others
  from public.post_likes l join own p on p.id=l.post_id join public.profiles pr on pr.id=l.user_id
  where l.user_id<>p.user_id and l.created_at>=now()-interval '90 days'
 ), activity as (
  select 'like'::text kind,l.post_id,null::uuid reply_id,l.handle actor_handle,l.created_at occurred_at,l.others other_likes,null::text reply_body
  from ranked_likes l where l.rank=1
  union all
  select 'reply',r.post_id,r.id,pr.handle,r.created_at,0::bigint,r.body
  from public.post_replies r join own p on p.id=r.post_id join public.profiles pr on pr.id=r.user_id
  where r.user_id<>p.user_id and r.deleted_at is null
    and r.created_at>=now()-interval '90 days'
 )
 select * from activity order by occurred_at desc,post_id,reply_id limit 50;
$$;

revoke all on function public.set_meal_like(uuid,boolean),public.add_meal_reply(uuid,text),
 public.delete_meal_reply(uuid,uuid),public.read_meal_replies(uuid,timestamptz,uuid,integer),
 public.read_meal_engagement(uuid[]),public.read_meal_activity() from public,anon,authenticated;
grant execute on function public.set_meal_like(uuid,boolean),public.add_meal_reply(uuid,text),
 public.delete_meal_reply(uuid,uuid),public.read_meal_replies(uuid,timestamptz,uuid,integer),
 public.read_meal_activity() to authenticated;
grant execute on function public.read_meal_engagement(uuid[]) to anon,authenticated;

-- The original RPC signature remains unchanged for old deployments.
create or replace function public.public_meal_ids(p_before_eaten timestamptz,p_before_id uuid,p_limit integer,p_excluded_ids uuid[],p_discover boolean)
returns table(id uuid,eaten_at timestamptz,has_more boolean)
language plpgsql stable security definer set search_path=public,pg_temp as $$
begin
 if p_discover is null or (p_discover and public.joined_uid() is null) then
  raise exception 'Authentication required' using errcode='42501';
 end if;
 if p_limit is null or p_limit<1 or p_limit>12 or(p_before_eaten is null)<>(p_before_id is null)
 or cardinality(p_excluded_ids)>12 or array_position(p_excluded_ids,null)is not null
 or(p_excluded_ids is null and p_before_eaten is not null)then raise exception 'Invalid public meal page'using errcode='22023';end if;
 return query with eligible as materialized(
  select p.id,p.user_id,p.eaten_at,exists(select 1 from public.official_example_meals e where e.post_id=p.id)as example,
   row_number()over(partition by p.user_id order by p.eaten_at desc,p.id desc)as person_position
  from public.posts p where public.photo_screen_allows(p.id,null) and p.visibility='everyone'and p.status='ready'and p.deleted_at is null
   and p.eaten_at<=now()+interval '5 minutes'
   and (not p_discover or p.user_id<>public.joined_uid())
   and exists(select 1 from public.post_media m where m.post_id=p.id and m.kind='photo')
   and((not exists(select 1 from public.official_example_meals e where e.post_id=p.id)and not exists(select 1 from public.official_example_accounts a where a.user_id=p.user_id))or public.official_example_ready(p.id))
 ),real_page as(
  select e.id,e.eaten_at,false as example from eligible e where not e.example
   and(p_excluded_ids is not null or e.person_position<=2)
   and(p_excluded_ids is null or not(e.id=any(p_excluded_ids)))
   and(p_before_eaten is null or(e.eaten_at,e.id)<(p_before_eaten,p_before_id))
  order by e.eaten_at desc,e.id desc limit p_limit
 ),example_page as(
  select e.id,e.eaten_at,true as example from eligible e where e.example and p_excluded_ids is null
  order by e.eaten_at desc,e.id desc limit greatest(p_limit-(select count(*)::integer from real_page),0)
 ),selected as(select * from real_page union all select * from example_page),more as(
  select exists(select 1 from eligible e where not e.example and not exists(select 1 from selected s where s.id=e.id)
   and(p_excluded_ids is null or not(e.id=any(p_excluded_ids)))
   and(p_before_eaten is null or(e.eaten_at,e.id)<(p_before_eaten,p_before_id)))as present
 )select s.id,s.eaten_at,m.present from selected s cross join more m order by s.example,s.eaten_at desc,s.id desc;
end $$;

create or replace function public.public_meal_ids(p_before_eaten timestamptz default null,p_before_id uuid default null,p_limit integer default 12,p_excluded_ids uuid[] default null)
returns table(id uuid,eaten_at timestamptz,has_more boolean)
language sql stable security definer set search_path=public,pg_temp as $$
 select * from public.public_meal_ids(p_before_eaten,p_before_id,p_limit,p_excluded_ids,false)
$$;
revoke all on function public.public_meal_ids(timestamptz,uuid,integer,uuid[],boolean) from public,anon,authenticated;
grant execute on function public.public_meal_ids(timestamptz,uuid,integer,uuid[],boolean) to authenticated;

notify pgrst,'reload schema';
commit;
