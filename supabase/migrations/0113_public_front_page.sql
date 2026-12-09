-- #1583. Read-only public discovery; no base-table grants or content cache.
begin;

create function public.public_meal_ids(p_before_eaten timestamptz default null,p_before_id uuid default null,p_limit integer default 12,p_excluded_ids uuid[] default null)
returns table(id uuid,eaten_at timestamptz,has_more boolean)
language plpgsql stable security definer set search_path=public,pg_temp as $$
begin
 if p_limit is null or p_limit<1 or p_limit>12 or (p_before_eaten is null)<>(p_before_id is null)
  or cardinality(p_excluded_ids)>12 or array_position(p_excluded_ids,null) is not null
  or (p_excluded_ids is null and p_before_eaten is not null) then
  raise exception 'Invalid public meal page' using errcode='22023';
 end if;
 return query
 with eligible as materialized (
  select p.id,p.user_id,p.eaten_at,row_number()over(partition by p.user_id order by p.eaten_at desc,p.id desc) as person_position
  from public.posts p where p.visibility='everyone' and p.status='ready' and p.deleted_at is null
   and p.eaten_at<=now()+interval '5 minutes'
   and exists(select 1 from public.post_media m where m.post_id=p.id and m.kind='photo')
 ), selected as (
  select e.id,e.eaten_at from eligible e
  where (p_excluded_ids is not null or e.person_position<=2)
   and (p_excluded_ids is null or not(e.id=any(p_excluded_ids)))
   and (p_before_eaten is null or (e.eaten_at,e.id)<(p_before_eaten,p_before_id))
  order by e.eaten_at desc,e.id desc limit p_limit
 ), more as (
  select exists(select 1 from eligible e where not exists(select 1 from selected s where s.id=e.id)
   and (p_excluded_ids is null or (not(e.id=any(p_excluded_ids)) and (p_before_eaten is null or (e.eaten_at,e.id)<(p_before_eaten,p_before_id))))) as present
 ) select s.id,s.eaten_at,m.present from selected s cross join more m order by s.eaten_at desc,s.id desc;
end $$;
revoke all on function public.public_meal_ids(timestamptz,uuid,integer,uuid[]) from public,anon,authenticated,service_role;
grant execute on function public.public_meal_ids(timestamptz,uuid,integer,uuid[]) to anon,authenticated,service_role;

-- Strict Everyone resolver, including for a caller who can also view private meals.
create function public.resolve_public_meal_share(p_code text) returns uuid
language sql stable security definer set search_path=public,pg_temp as $$
 select p.id from public.posts p where p.id=public.resolve_meal_share(p_code)
  and p.visibility='everyone' and p.status='ready' and p.deleted_at is null
$$;
revoke all on function public.resolve_public_meal_share(text) from public,anon,authenticated,service_role;
grant execute on function public.resolve_public_meal_share(text) to anon,authenticated,service_role;

-- Data only: the suggestion screen waits on the designer. No account IDs,
-- private counts or arbitrary client-supplied sharer IDs cross this boundary.
create function public.public_follow_suggestions(p_share_code text default null) returns setof jsonb
language plpgsql stable security definer set search_path=public,pg_temp as $$
declare viewer uuid:=auth.uid(); sharer uuid; selected_ids uuid[];
begin
 if viewer is null then raise exception 'Authentication required' using errcode='42501'; end if;
 if p_share_code is not null and p_share_code ~ '^[2-9A-HJ-NP-Za-km-z]{8}$' then
  select p.user_id into sharer from public.posts p where p.id=public.resolve_public_meal_share(p_share_code);
 end if;
 with candidates as (
  select p.id,p.user_id,p.eaten_at,row_number()over(partition by p.user_id order by p.eaten_at desc,p.id desc) as person_position
  from public.posts p where p.visibility='everyone' and p.status='ready' and p.deleted_at is null
   and p.eaten_at<=now()+interval '5 minutes'
   and p.eaten_at>=now()-interval '14 days' and p.user_id<>viewer
   and exists(select 1 from public.post_media m where m.post_id=p.id and m.kind='photo')
   and not exists(select 1 from public.follows f where f.follower_id=viewer and f.followee_id=p.user_id)
 ), selected as (
  select c.id,c.eaten_at,c.user_id from candidates c where c.person_position=1
  order by (c.user_id=sharer) desc nulls last,c.eaten_at desc,c.id desc limit 5
 ) select coalesce(array_agg(s.id order by (s.user_id=sharer) desc nulls last,s.eaten_at desc,s.id desc),array[]::uuid[]) into selected_ids from selected s;
 return query select jsonb_build_object('handle',card->>'handle','avatar_url',card->'avatar_url','photo',card->'photos'->0)
  from unnest(selected_ids)with ordinality selected(id,position)
  join public.read_public_meals(selected_ids)card on card->>'id'=selected.id::text
  where jsonb_array_length(card->'photos')>0 order by selected.position;
end $$;
revoke all on function public.public_follow_suggestions(text) from public,anon,authenticated,service_role;
grant execute on function public.public_follow_suggestions(text) to authenticated;
-- Monotonic per-account acknowledgement; no client update/delete/reset path.
create table public.public_audience_notices(user_id uuid primary key references public.profiles(id) on delete cascade,shown_at timestamptz not null default now());
alter table public.public_audience_notices enable row level security;
create policy public_audience_notice_self on public.public_audience_notices for select to authenticated using(user_id=auth.uid());
revoke all on public.public_audience_notices from public,anon,authenticated;
grant select on public.public_audience_notices to authenticated;
grant all on public.public_audience_notices to service_role;
create function public.acknowledge_public_audience_notice() returns boolean
language plpgsql security definer set search_path=public,pg_temp as $$
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501';end if;
 insert into public.public_audience_notices(user_id)values(auth.uid())on conflict(user_id)do nothing;
 return true;
end $$;
revoke all on function public.acknowledge_public_audience_notice() from public,anon,authenticated,service_role;
grant execute on function public.acknowledge_public_audience_notice() to authenticated;
commit;
