begin;
set local lock_timeout='1s';
set local statement_timeout='5s';

create function public.read_public_profile_person(p_handle text)
returns table(handle text,avatar_url text,followers bigint,following bigint,meals bigint,follow_state text,display_name text)
language sql stable security definer set search_path=public,pg_temp as $$
  select p.handle,case when p.avatar_media_id is null then null
    else '/a/'||p.avatar_media_id::text||'_'||p.avatar_secret||'.webp' end,
    (select count(*) from public.follows f where f.followee_id=p.id and f.status='accepted'),
    (select count(*) from public.follows f where f.follower_id=p.id and f.status='accepted'),
    (select count(*) from public.posts m where m.user_id=p.id and m.status='ready'
      and m.deleted_at is null and m.visibility='everyone'),
    null::text,p.display_name
  from public.profiles p where p.id=public.resolve_social_handle(p_handle)
$$;

create function public.read_profile_cards(
  p_author_handle text,p_before_eaten timestamptz default null,
  p_before_id uuid default null,p_limit integer default 21
) returns setof jsonb
language plpgsql stable security definer set search_path=public,pg_temp as $$
declare author uuid:=public.resolve_social_handle(p_author_handle);viewer uuid:=public.joined_uid();
begin
  if p_limit is null or p_limit<1 or p_limit>50
    or ((p_before_eaten is null)<>(p_before_id is null)) then
    raise exception 'Invalid social page' using errcode='22023';
  end if;
  if author is null then return;end if;
  if exists(select 1 from public.follows f where f.follower_id=viewer
    and f.followee_id=author and f.status='accepted') then
    return query select * from public.read_social_cards(null,p_before_eaten,p_before_id,p_limit,p_author_handle);
    return;
  end if;
  -- The existing public projection applies photo admission and official-example policy.
  -- Limit the eligible output, so a filtered public candidate cannot end pagination early.
  return query select card.value
    from public.posts meal
    cross join lateral public.read_public_meals(array[meal.id]) as card(value)
    where meal.user_id=author and meal.status='ready' and meal.deleted_at is null
      and meal.visibility='everyone'
      and (p_before_eaten is null or (meal.eaten_at,meal.id)<(p_before_eaten,p_before_id))
    order by meal.eaten_at desc,meal.id desc limit p_limit;
end $$;

revoke all on function public.read_public_profile_person(text),public.read_profile_cards(text,timestamptz,uuid,integer)
  from public,anon,authenticated;
grant execute on function public.read_public_profile_person(text),public.read_profile_cards(text,timestamptz,uuid,integer)
  to anon,authenticated;

notify pgrst, 'reload schema';
commit;
