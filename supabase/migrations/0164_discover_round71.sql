begin;
set local lock_timeout='1s';
set local statement_timeout='5s';

-- Both tabs use the same public-photo eligibility filter. This helper is not
-- callable through PostgREST. The two bounded reads expose public fields only.
create function public.discover_eligible_meals()
returns table(id uuid, owner_id uuid, eaten_at timestamptz, example boolean)
language sql stable as $$
 select p.id,p.user_id,p.eaten_at,a.user_id is not null
 from public.posts p
 left join public.official_example_accounts a on a.user_id=p.user_id
 where p.visibility='everyone' and p.status='ready' and p.deleted_at is null
   and p.eaten_at<=now()+interval '5 minutes' and p.user_id is distinct from auth.uid()
   and public.photo_screen_allows(p.id,null)
   and exists(select 1 from public.post_media m where m.post_id=p.id and m.kind='photo')
   and (case when a.user_id is not null then public.official_example_ready(p.id)
     else not exists(select 1 from public.official_example_meals e where e.post_id=p.id) end)
$$;

create function public.discover_meal_ids(p_before_eaten timestamptz,p_before_id uuid,p_limit integer default 12)
returns table(id uuid,eaten_at timestamptz,follow_state text,has_more boolean)
language plpgsql stable security definer set search_path=public,pg_temp as $$
declare viewer uuid:=public.joined_uid();
begin
 if p_limit is null or p_limit not between 1 and 12 or
    (p_before_eaten is null)<>(p_before_id is null) then
   raise exception 'Invalid Discover meal page' using errcode='22023';
 end if;
 return query
 with page as materialized (
   select c.id,c.eaten_at,c.owner_id,c.example from public.discover_eligible_meals() c
   where p_before_id is null or (c.eaten_at,c.id)<(p_before_eaten,p_before_id)
   order by c.eaten_at desc,c.id desc limit p_limit+1
 )
 select p.id,p.eaten_at,case when p.example then null else f.status::text end,
   (select count(*)>p_limit from page)
 from page p
 left join public.follows f on f.follower_id=viewer and f.followee_id=p.owner_id
 order by p.eaten_at desc,p.id desc limit p_limit;
end $$;

create function public.discover_people(p_before_eaten timestamptz,p_before_id uuid,p_limit integer default 12)
returns table(last_post_id uuid,last_eaten_at timestamptz,handle text,avatar_url text,meal_count bigint,
 photos text[],follow_state text,example boolean,has_more boolean)
language plpgsql stable security definer set search_path=public,pg_temp as $$
declare viewer uuid:=public.joined_uid();
begin
 if p_limit is null or p_limit not between 1 and 12 or
    (p_before_eaten is null)<>(p_before_id is null) then
   raise exception 'Invalid Discover people page' using errcode='22023';
 end if;
 return query
 with eligible as materialized (
   select c.* from public.discover_eligible_meals() c
   where not exists(select 1 from public.follows f where f.follower_id=viewer
     and f.followee_id=c.owner_id and f.status='accepted')
 ), newest as (
   select distinct on(e.owner_id) e.owner_id,e.id,e.eaten_at,e.example,
     count(*)over(partition by e.owner_id) as total
   from eligible e order by e.owner_id,e.eaten_at desc,e.id desc
 ), page as materialized (
   select n.* from newest n join public.profiles author on author.id=n.owner_id
   where author.handle is not null and (p_before_id is null or (n.eaten_at,n.id)<(p_before_eaten,p_before_id))
   order by n.eaten_at desc,n.id desc limit p_limit+1
 )
 select p.id,p.eaten_at,author.handle,
   case when author.avatar_media_id is not null and author.avatar_secret is not null
     then '/a/'||author.avatar_media_id::text||'_'||author.avatar_secret||'.webp' end,
   p.total,
   array(
     select '/p/'||m.id::text||'_'||m.photo_secret||'_v2_320.webp'
     from eligible e
     cross join lateral (
       select photo.id,photo.photo_secret from public.post_media photo
       where photo.post_id=e.id and photo.kind='photo' and photo.photo_secret~'^[a-f0-9]{32}$'
       order by photo.position,photo.id limit 1
     ) m
     where e.owner_id=p.owner_id order by e.eaten_at desc,e.id desc limit 3
   ),
   case when p.example then null else f.status::text end,p.example,(select count(*)>p_limit from page)
 from page p
 join public.profiles author on author.id=p.owner_id
 left join public.follows f on f.follower_id=viewer and f.followee_id=p.owner_id
 order by p.eaten_at desc,p.id desc limit p_limit;
end $$;

revoke all on function public.discover_eligible_meals(), public.discover_meal_ids(timestamptz,uuid,integer),
 public.discover_people(timestamptz,uuid,integer) from public,anon,authenticated;
grant execute on function public.discover_meal_ids(timestamptz,uuid,integer),
 public.discover_people(timestamptz,uuid,integer) to anon,authenticated;

notify pgrst,'reload schema';
commit;
