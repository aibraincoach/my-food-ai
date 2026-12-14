begin;
set local lock_timeout='1s';
set local statement_timeout='5s';

-- Apply after the Round 71 client is live. Restore the stand-alone public
-- front-page implementation before retiring the Part A Discover overload.
create or replace function public.public_meal_ids(p_before_eaten timestamptz default null,p_before_id uuid default null,p_limit integer default 12,p_excluded_ids uuid[] default null)
returns table(id uuid,eaten_at timestamptz,has_more boolean)
language plpgsql stable security definer set search_path=public,pg_temp as $$
begin
 if p_limit is null or p_limit<1 or p_limit>12 or(p_before_eaten is null)<>(p_before_id is null)
 or cardinality(p_excluded_ids)>12 or array_position(p_excluded_ids,null)is not null
 or(p_excluded_ids is null and p_before_eaten is not null)then raise exception 'Invalid public meal page'using errcode='22023';end if;
 return query with eligible as materialized(
  select p.id,p.user_id,p.eaten_at,exists(select 1 from public.official_example_meals e where e.post_id=p.id)as example,
   row_number()over(partition by p.user_id order by p.eaten_at desc,p.id desc)as person_position
  from public.posts p where public.photo_screen_allows(p.id,null) and p.visibility='everyone'and p.status='ready'and p.deleted_at is null
   and p.eaten_at<=now()+interval '5 minutes'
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

drop function public.public_meal_ids(timestamptz,uuid,integer,uuid[],boolean);

notify pgrst,'reload schema';
commit;
