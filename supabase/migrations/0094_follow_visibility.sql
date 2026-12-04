-- #1466/#1467. LOCAL CANDIDATE ONLY: production apply and app merge are held.
-- Recheck number allocation against main and held/open PR migrations before release.
begin;

alter table public.profiles
  add column default_visibility text not null default 'only_me'
    check (default_visibility in ('only_me','followers','everyone')),
  add column show_social boolean not null default true,
  add column avatar_secret text not null
    default replace(gen_random_uuid()::text,'-','')
    check (avatar_secret ~ '^[a-f0-9]{32}$');

-- Replace the existing private-only contract. No legacy value remains.
alter table public.posts drop constraint posts_visibility_check;
alter table public.posts alter column visibility drop default;
update public.posts set visibility='only_me' where visibility='private';
alter table public.posts add constraint posts_visibility_check
  check (visibility in ('only_me','followers','everyone'));

create function public.default_meal_visibility() returns trigger
language plpgsql security definer set search_path=public,pg_temp as $$
begin
  if new.visibility is null then
    select p.default_visibility into new.visibility
      from public.profiles p where p.id=new.user_id;
    if not found then
      raise exception 'Meal owner not found' using errcode='23503';
    end if;
  end if;
  return new;
end $$;
revoke all on function public.default_meal_visibility() from public,anon,authenticated;
create trigger posts_default_visibility before insert on public.posts
  for each row execute function public.default_meal_visibility();

create table public.follows (
  follower_id uuid not null references public.profiles(id) on delete cascade,
  followee_id uuid not null references public.profiles(id) on delete cascade,
  status text not null default 'pending' check (status in ('pending','accepted')),
  created_at timestamptz not null default now(),
  primary key(follower_id,followee_id),
  check(follower_id<>followee_id)
);
create index follows_incoming on public.follows(followee_id,status,created_at);
create index follows_accepted on public.follows(follower_id,followee_id)
  where status='accepted';
alter table public.follows enable row level security;
create policy follows_participant_select on public.follows for select to authenticated
  using(auth.uid() in (follower_id,followee_id));
create policy follows_request_insert on public.follows for insert to authenticated
  with check(follower_id=auth.uid() and status='pending');
create policy follows_followee_accept on public.follows for update to authenticated
  using(followee_id=auth.uid() and status='pending')
  with check(followee_id=auth.uid() and status='accepted');
create policy follows_participant_delete on public.follows for delete to authenticated
  using(auth.uid() in (follower_id,followee_id));
-- Identity and creation time cannot be rewritten while accepting a request.
revoke all on public.follows from public,anon,authenticated;
grant select,delete on public.follows to authenticated;
grant insert(follower_id,followee_id),update(status) on public.follows to authenticated;
grant all on public.follows to service_role;

-- The only visibility decision. Its caller is auth.uid(), never a supplied
-- viewer id. Definer access avoids recursive RLS through posts and follows.
create function public.can_view_post(p_post_id uuid) returns boolean
language sql stable security definer set search_path=public,pg_temp as $$
  select auth.uid() is not null and exists(
    select 1 from public.posts p where p.id=p_post_id and p.deleted_at is null
      and (p.user_id=auth.uid() or p.visibility='everyone'
        or (p.visibility='followers' and exists(
          select 1 from public.follows f where f.follower_id=auth.uid()
            and f.followee_id=p.user_id and f.status='accepted')))
  )
$$;
revoke all on function public.can_view_post(uuid) from public,anon;
grant execute on function public.can_view_post(uuid) to authenticated;

-- Base-table and storage policies stay owner-only. Only the explicit card
-- projection below exposes shared data; owner hot paths retain their RLS.

create index profiles_social_handle on public.profiles(lower(handle));
create index posts_social_author on public.posts(user_id,eaten_at desc,id desc)
  where deleted_at is null and visibility in ('followers','everyone');

-- Internal resolver: exact case wins, otherwise a unique case-insensitive match.
-- Not exposed as an authenticated account-id lookup.
create function public.resolve_social_handle(p_handle text) returns uuid
language plpgsql stable set search_path=public,pg_temp as $$
declare person uuid;
begin
  select p.id into person from public.profiles p where p.handle=btrim(p_handle);
  if found then return person;end if;
  begin
    select p.id into strict person from public.profiles p
      where lower(p.handle)=lower(btrim(p_handle));
  exception when no_data_found or too_many_rows then return null;
  end;
  return person;
end $$;
revoke all on function public.resolve_social_handle(text) from public,anon,authenticated;

-- One bounded counter row per person, inaccessible to clients.
create table public.social_search_hits (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  minute timestamptz not null,
  hits integer not null check(hits between 1 and 30)
);
alter table public.social_search_hits enable row level security;
revoke all on table public.social_search_hits from public,anon,authenticated;

-- The only people-search path. Returned rows contain no account identifiers.
create function public.search_social_people(p_query text)
returns table(handle text,avatar_url text)
language plpgsql security definer set search_path=public,pg_temp as $$
declare viewer uuid:=auth.uid(); query text:=btrim(p_query); escaped text;
  bucket timestamptz:=date_trunc('minute',clock_timestamp());
begin
  if viewer is null then return;end if;
  if query is null or char_length(query) not between 2 and 80 then
    raise exception 'Search requires 2 to 80 characters' using errcode='22023';
  end if;
  insert into public.social_search_hits(user_id,minute,hits) values(viewer,bucket,1)
    on conflict(user_id) do update set minute=excluded.minute,
      hits=case when social_search_hits.minute=excluded.minute
        then social_search_hits.hits+1 else 1 end
    where social_search_hits.minute<>excluded.minute or social_search_hits.hits<30;
  if not found then raise exception 'Search limit reached' using errcode='PT429';end if;
  escaped:=replace(replace(replace(lower(query),chr(92),chr(92)||chr(92)),
    '%',chr(92)||'%'),'_',chr(92)||'_');
  return query select p.handle,case when p.avatar_media_id is null then null
    else '/a/'||p.avatar_media_id::text||'_'||p.avatar_secret||'.webp' end
    from public.profiles p
    where lower(p.handle) like '%'||escaped||'%' escape chr(92)
    order by case when p.handle=query then 0
      when lower(p.handle)=lower(query) then 1
      when lower(p.handle) like escaped||'%' escape chr(92) then 2 else 3 end,
      p.handle collate "C"
    limit 20;
end $$;

-- Signed-in people can read handles and opaque avatars, never base profiles.
create function public.social_profiles(p_ids uuid[])
returns table(id uuid,handle text,avatar_url text)
language plpgsql stable security definer set search_path=public,pg_temp as $$
begin
  if auth.uid() is null then return;end if;
  if cardinality(p_ids)>50 then
    raise exception 'At most 50 people per request' using errcode='22023';
  end if;
  return query select p.id,p.handle,case when p.avatar_media_id is null then null
    else '/a/'||p.avatar_media_id::text||'_'||p.avatar_secret||'.webp' end
  from public.profiles p where p.id=any(p_ids);
end $$;

create function public.social_lists(p_handle text)
returns table(direction text,handle text,avatar_url text)
language plpgsql stable security definer set search_path=public,pg_temp as $$
declare person uuid;
begin
  if auth.uid() is null then return;end if;
  person:=public.resolve_social_handle(p_handle);
  if person is null or not (person=auth.uid() or exists(
    select 1 from public.follows f where f.follower_id=auth.uid()
      and f.followee_id=person and f.status='accepted')) then return;end if;
  return query select case when f.followee_id=person then 'followers' else 'following' end,
    p.handle,case when p.avatar_media_id is null then null
      else '/a/'||p.avatar_media_id::text||'_'||p.avatar_secret||'.webp' end
    from public.follows f join public.profiles p
      on p.id=case when f.followee_id=person then f.follower_id else f.followee_id end
    where f.status='accepted' and person in(f.followee_id,f.follower_id)
    order by 1,p.handle collate "C";
end $$;

create function public.social_counts(p_handle text)
returns table(followers bigint,following bigint)
language plpgsql stable security definer set search_path=public,pg_temp as $$
declare person uuid;
begin
  if auth.uid() is null then return;end if;
  person:=public.resolve_social_handle(p_handle);
  if person is null then return;end if;
  return query select
    (select count(*) from public.follows f where f.followee_id=person and f.status='accepted'),
    (select count(*) from public.follows f where f.follower_id=person and f.status='accepted');
end $$;

create function public.social_connections()
returns table(handle text,avatar_url text,direction text,status text)
language sql stable security definer set search_path=public,pg_temp as $$
  select p.handle,case when p.avatar_media_id is null then null
    else '/a/'||p.avatar_media_id::text||'_'||p.avatar_secret||'.webp' end,
    case when f.follower_id=auth.uid() then 'outgoing' else 'incoming' end,f.status
  from public.follows f join public.profiles p
    on p.id=case when f.follower_id=auth.uid() then f.followee_id else f.follower_id end
  where auth.uid() is not null and auth.uid() in(f.follower_id,f.followee_id)
  order by f.created_at desc,p.handle
$$;

create function public.request_social_follow(p_handle text) returns text
language plpgsql security definer set search_path=public,pg_temp as $$
declare person uuid; result text;
begin
  if auth.uid() is null then raise exception 'Sign in required' using errcode='42501';end if;
  person:=public.resolve_social_handle(p_handle);
  if person is null then raise exception 'Person not found' using errcode='P0002';end if;
  if person=auth.uid() then raise exception 'Cannot follow yourself' using errcode='22023';end if;
  insert into public.follows(follower_id,followee_id)
    values(auth.uid(),person) on conflict(follower_id,followee_id)do nothing;
  select f.status into result from public.follows f
    where f.follower_id=auth.uid() and f.followee_id=person;
  return result;
end $$;

create function public.act_social_follow(p_handle text,p_action text) returns boolean
language plpgsql security definer set search_path=public,pg_temp as $$
declare person uuid;
begin
  if auth.uid() is null then raise exception 'Sign in required' using errcode='42501';end if;
  person:=public.resolve_social_handle(p_handle);
  if person is null then return false;end if;
  if p_action='approve' then
    update public.follows set status='accepted' where follower_id=person
      and followee_id=auth.uid() and status='pending';
  elsif p_action in('decline','remove') then
    delete from public.follows where follower_id=person and followee_id=auth.uid()
      and status=case when p_action='decline' then 'pending' else 'accepted' end;
  elsif p_action in('cancel','unfollow') then
    delete from public.follows where follower_id=auth.uid() and followee_id=person
      and status=case when p_action='cancel' then 'pending' else 'accepted' end;
  else raise exception 'Unknown follow action' using errcode='22023';
  end if;
  return found;
end $$;

create function public.apply_my_meal_visibility(p_visibility text) returns integer
language plpgsql security definer set search_path=public,pg_temp as $$
declare changed integer;
begin
  if auth.uid() is null then raise exception 'Sign in required' using errcode='42501';end if;
  if p_visibility is null or p_visibility not in('only_me','followers','everyone') then
    raise exception 'Invalid meal visibility' using errcode='22023';
  end if;
  update public.profiles set default_visibility=p_visibility where id=auth.uid();
  if not found then raise exception 'Profile not found' using errcode='P0002';end if;
  update public.posts set visibility=p_visibility where user_id=auth.uid() and deleted_at is null;
  get diagnostics changed=row_count;
  return changed;
end $$;

-- Both the social list and a follower's meal page use this one projection.
-- No private post metadata, account id, path, original, mask or thread escapes.
create function public.read_social_cards(
  p_post_id uuid default null,p_before_eaten timestamptz default null,
  p_before_id uuid default null,p_limit integer default 20
) returns setof jsonb
language plpgsql stable security definer set search_path=public,pg_temp as $$
declare authorized_ids uuid[];
begin
  if auth.uid() is null then return;end if;
  if not exists(select 1 from public.profiles viewer
    where viewer.id=auth.uid() and viewer.show_social) then return;end if;
  if p_limit is null or p_limit<1 or p_limit>50
    or ((p_before_eaten is null)<>(p_before_id is null)) then
    raise exception 'Invalid social page' using errcode='22023';
  end if;
  select array_agg(page.id order by page.eaten_at desc,page.id desc)
    into authorized_ids from (
      select candidate.id,candidate.eaten_at from (
        select meal.id,meal.eaten_at from public.posts meal
          where p_post_id is not null and meal.id=p_post_id
            and meal.status='ready' and meal.deleted_at is null
            and public.can_view_post(meal.id)
        union all
        select meal.id,meal.eaten_at from public.follows f
          join public.posts meal on meal.user_id=f.followee_id
          where p_post_id is null and f.follower_id=auth.uid() and f.status='accepted'
            and meal.status='ready' and meal.deleted_at is null
            and meal.visibility in('followers','everyone')
            and public.can_view_post(meal.id)
      )candidate
      where p_before_eaten is null
        or (candidate.eaten_at,candidate.id)<(p_before_eaten,p_before_id)
      order by candidate.eaten_at desc,candidate.id desc limit p_limit
    ) page;
  if authorized_ids is null then return;end if;
  if exists(select 1 from public.post_media m where m.post_id=any(authorized_ids)
    and m.kind='photo' and (m.photo_secret is null or m.photo_secret!~'^[a-f0-9]{32}$')) then
    raise exception 'Shared photo address unavailable' using errcode='22023';
  end if;
  return query select jsonb_build_object(
    'id',meal.id,'handle',author.handle,
    'avatar_url',case when author.avatar_media_id is null then null
      else '/a/'||author.avatar_media_id::text||'_'||author.avatar_secret||'.webp' end,
    'eaten_at',meal.eaten_at,'caption',meal.caption,'visibility',meal.visibility,
    'photos',coalesce((select jsonb_agg(jsonb_build_object(
      'url','/p/'||m.id::text||'_'||m.photo_secret||'_1080.webp',
      'width',m.width,'height',m.height,'not_eaten',m.not_eaten
    )order by m.position,m.id)from public.post_media m
      where m.post_id=meal.id and m.kind='photo'),'[]'::jsonb),
    'items',coalesce((select jsonb_agg(jsonb_build_object(
      'id',i.id,'name',i.name,'portion_text',i.portion_text,'portion_grams',i.portion_grams,
      'count_text',i.count_text,'not_eaten_grams',i.not_eaten_grams,
      'not_eaten_calories',i.not_eaten_calories,'not_eaten_count_text',i.not_eaten_count_text,
      'calories',n.calories,'protein_g',n.protein_g,'carbs_g',n.carbs_g,
      'fat_g',n.fat_g,'fibre_g',n.fibre_g,'sugar_g',n.sugar_g,'sodium_mg',n.sodium_mg,
      'micronutrients',coalesce((select jsonb_agg(jsonb_build_object(
        'nutrientId',nutrient->'nutrientId',
        'nutrientName',nutrient->'nutrientName',
        'unitName',nutrient->'unitName',
        'value',nutrient->'value'))from
        jsonb_array_elements(coalesce(n.micronutrients,'[]'::jsonb))nutrient
        where nutrient->>'nutrientId'='1051'),'[]'::jsonb)
    )order by i.created_at,i.id)from public.post_items i
      left join public.item_nutrition n on n.post_item_id=i.id
      where i.post_id=meal.id and i.superseded_at is null),'[]'::jsonb)
  )from public.posts meal join public.profiles author on author.id=meal.user_id
    where meal.id=any(authorized_ids) order by meal.eaten_at desc,meal.id desc;
end $$;
revoke all on function public.read_social_cards(uuid,timestamptz,uuid,integer) from public,anon;
grant execute on function public.read_social_cards(uuid,timestamptz,uuid,integer) to authenticated;

revoke all on function public.search_social_people(text),public.social_profiles(uuid[]),
  public.social_lists(text),public.social_counts(text),
  public.social_connections(),public.request_social_follow(text),
  public.act_social_follow(text,text),public.apply_my_meal_visibility(text)
  from public,anon;
grant execute on function public.search_social_people(text),public.social_profiles(uuid[]),
  public.social_lists(text),public.social_counts(text),
  public.social_connections(),public.request_social_follow(text),
  public.act_social_follow(text,text),public.apply_my_meal_visibility(text)
  to authenticated;
notify pgrst,'reload schema';
commit;
