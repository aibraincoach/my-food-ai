begin;
set local lock_timeout = '1s';
set local statement_timeout = '30s';

create index if not exists posts_public_meal_page_idx on public.posts (eaten_at desc, id desc)
 where visibility = 'everyone' and status = 'ready' and deleted_at is null;

-- #1917 planner design: page public meals as CARDS (singles or whole groups), not raw photos.
drop function if exists public.public_meal_ids(timestamptz, uuid, integer, uuid[]);

create function public.public_meal_ids(
  p_before_eaten timestamptz default null,
  p_before_id uuid default null,
  p_limit integer default 12,
  p_excluded_ids uuid[] default null
)
returns table (id uuid, eaten_at timestamptz, has_more boolean, group_id uuid, member_ids uuid[])
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
#variable_conflict use_column
begin
  if p_limit is null or p_limit < 1 or p_limit > 12
    or (p_before_eaten is null) <> (p_before_id is null)
    or cardinality(p_excluded_ids) > 12 or array_position(p_excluded_ids, null) is not null
    or (p_excluded_ids is null and p_before_eaten is not null)
  then
    raise exception 'Invalid public meal page' using errcode = '22023';
  end if;

  return query
  with eligible as materialized (
    select
      p.id,
      p.user_id,
      p.eaten_at,
      exists (select 1 from public.official_example_meals e where e.post_id = p.id) as example
    from public.posts p
    where public.photo_screen_allows(p.id, null)
      and p.visibility = 'everyone'
      and p.status = 'ready'
      and p.deleted_at is null
      and p.eaten_at <= now() + interval '5 minutes'
      and exists (select 1 from public.post_media m where m.post_id = p.id and m.kind = 'photo')
      and (p_before_eaten is null or (p.eaten_at, p.id) < (p_before_eaten, p_before_id))
      and (
        (not exists (select 1 from public.official_example_meals e where e.post_id = p.id)
          and not exists (select 1 from public.official_example_accounts a where a.user_id = p.user_id))
        or public.official_example_ready(p.id)
      )
  ),
  group_sizes as (
    select group_id, count(*)::int as member_total
    from public.meal_group_posts
    group by group_id
    having count(*) >= 2
  ),
  eligible_group_counts as (
    select mgp.group_id, count(*)::int as eligible_total
    from public.meal_group_posts mgp
    join eligible e on e.id = mgp.post_id and not e.example
    group by mgp.group_id
  ),
  full_groups as (
    select g.group_id
    from group_sizes g
    join eligible_group_counts c on c.group_id = g.group_id and c.eligible_total = g.member_total
  ),
  anchors as (
    select distinct on (fg.group_id)
      fg.group_id,
      gp.post_id as anchor_id
    from full_groups fg
    join public.meal_group_posts gp on gp.group_id = fg.group_id
    order by fg.group_id, gp.position, gp.post_id
  ),
  member_arrays as (
    select
      gp.group_id,
      array_agg(gp.post_id order by gp.position, gp.post_id) as member_ids
    from public.meal_group_posts gp
    where gp.group_id in (select group_id from full_groups)
    group by gp.group_id
  ),
  card_rows as (
    select
      e.id,
      e.eaten_at,
      e.user_id,
      e.example,
      null::uuid as group_id,
      array[e.id]::uuid[] as member_ids
    from eligible e
    where not exists (
      select 1
      from public.meal_group_posts mgp
      join full_groups fg on fg.group_id = mgp.group_id
      where mgp.post_id = e.id
    )
    union all
    select
      e.id,
      e.eaten_at,
      e.user_id,
      e.example,
      a.group_id,
      ma.member_ids
    from eligible e
    join anchors a on a.anchor_id = e.id
    join member_arrays ma on ma.group_id = a.group_id
  ),
  cards as (
    select
      c.id,
      c.eaten_at,
      c.user_id,
      c.example,
      c.group_id,
      c.member_ids,
      row_number() over (partition by c.user_id order by c.eaten_at desc, c.id desc) as person_position
    from card_rows c
  ),
  real_page as (
    select c.id, c.eaten_at, c.group_id, c.member_ids, false as example
    from cards c
    where not c.example
      and (p_excluded_ids is not null or c.person_position <= 2)
      and (p_excluded_ids is null or not (c.id = any (p_excluded_ids)))
      and (p_before_eaten is null or (c.eaten_at, c.id) < (p_before_eaten, p_before_id))
    order by c.eaten_at desc, c.id desc
    limit p_limit
  ),
  example_page as (
    select c.id, c.eaten_at, c.group_id, c.member_ids, true as example
    from cards c
    where c.example and p_excluded_ids is null
    order by c.eaten_at desc, c.id desc
    limit greatest(p_limit - (select count(*)::integer from real_page), 0)
  ),
  selected as (
    select * from real_page
    union all
    select * from example_page
  ),
  more as (
    select exists (
      select 1
      from cards c
      where not c.example
        and not exists (select 1 from selected s where s.id = c.id)
        and (p_excluded_ids is null or not (c.id = any (p_excluded_ids)))
        and (p_before_eaten is null or (c.eaten_at, c.id) < (p_before_eaten, p_before_id))
    ) as present
  )
  select s.id, s.eaten_at, m.present, s.group_id, s.member_ids
  from selected s
  cross join more m
  order by s.example, s.eaten_at desc, s.id desc;
end;
$$;

revoke all on function public.public_meal_ids(timestamptz, uuid, integer, uuid[]) from public, anon, authenticated, service_role;
grant execute on function public.public_meal_ids(timestamptz, uuid, integer, uuid[]) to anon, authenticated, service_role;

notify pgrst, 'reload schema';
commit;