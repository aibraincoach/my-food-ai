begin;
set local lock_timeout='1s';
set local statement_timeout='5s';

create index posts_discover_page on public.posts(eaten_at desc,id desc)
where visibility='everyone' and status='ready' and deleted_at is null;

create function public.read_discover_meals(
  p_before_eaten timestamptz default null,
  p_before_id uuid default null,
  p_limit integer default 21
) returns setof jsonb
language plpgsql stable security definer set search_path=public,pg_temp as $$
declare viewer uuid:=public.joined_uid();
begin
  if p_limit is null or p_limit not between 1 and 50
    or (p_before_eaten is null)<>(p_before_id is null) then
    raise exception 'Invalid discover page' using errcode='22023';
  end if;
  if viewer is null then raise exception 'Joined account required' using errcode='42501'; end if;

  return query
  select card.value || jsonb_build_object('follow_state',
    case when edge.status='pending' then 'pending' else 'none' end)
  from public.posts meal
  join public.profiles author on author.id=meal.user_id and author.handle is not null
  left join public.follows edge on edge.follower_id=viewer and edge.followee_id=meal.user_id
  -- The projector's admission rules apply before the page size, so a meal it
  -- drops never shortens a page.
  cross join lateral public.read_public_meals(array[meal.id]) as card(value)
  where meal.user_id<>viewer and edge.status is distinct from 'accepted'
    and meal.visibility='everyone' and meal.status='ready' and meal.deleted_at is null
    -- #1730: official examples never fill Discover. Every example account is
    -- left out, enabled or not, and so is any meal registered as an example.
    and not exists(select 1 from public.official_example_accounts ex where ex.user_id=meal.user_id)
    and not exists(select 1 from public.official_example_meals ex where ex.post_id=meal.id)
    and (p_before_eaten is null or (meal.eaten_at,meal.id)<(p_before_eaten,p_before_id))
  order by meal.eaten_at desc,meal.id desc
  limit p_limit;
end $$;

revoke all on function public.read_discover_meals(timestamptz,uuid,integer) from public,anon,authenticated;
grant execute on function public.read_discover_meals(timestamptz,uuid,integer) to authenticated;
notify pgrst,'reload schema';
commit;
