-- #1583 part2. Apply/read back BEFORE the PM enables anonymous sign-ins.
-- Anonymous identity comes from Auth's protected row, never user metadata/JWT input.
begin;
create function public.is_anonymous_user(p_user_id uuid)returns boolean
language sql stable security definer set search_path=public,pg_temp as $$
 select coalesce((select is_anonymous from auth.users where id=p_user_id),false)
$$;
revoke all on function public.is_anonymous_user(uuid)from public,anon,authenticated;
grant execute on function public.is_anonymous_user(uuid)to service_role;

-- A guest has no invented handle. The existing profile FK still owns the meal.
alter table public.profiles alter column handle drop not null;
create function public.guard_anonymous_profile()returns trigger
language plpgsql security definer set search_path=public,pg_temp as $$
begin
 if public.is_anonymous_user(new.id)then
  if new.handle is not null or new.display_name is not null or new.role<>'user' or new.default_visibility<>'only_me' then
   raise exception 'Anonymous profile must remain private and unnamed' using errcode='42501';
  end if;
 elsif new.handle is null and (tg_op='INSERT' or old.handle is not null)then
  raise exception 'A chosen handle is required' using errcode='23514';
 end if;
 return new;
end$$;
create trigger anonymous_profile_guard before insert or update on public.profiles
 for each row execute function public.guard_anonymous_profile();
create function public.initialize_anonymous_profile()returns trigger
language plpgsql security definer set search_path=public,pg_temp as $$
begin
 if new.is_anonymous then
  insert into public.profiles(id,handle,default_visibility)values(new.id,null,'only_me');
 end if;
 return new;
end$$;
create trigger initialize_anonymous_profile after insert on auth.users
 for each row execute function public.initialize_anonymous_profile();

-- This lifetime receipt outlives a deleted meal. Auth deletion removes the receipt.
create table public.anonymous_meal_reservations(
 user_id uuid primary key references auth.users(id)on delete cascade,
 post_id uuid not null unique,
 created_at timestamptz not null default now()
);
alter table public.anonymous_meal_reservations enable row level security;
revoke all on public.anonymous_meal_reservations from public,anon,authenticated;
grant select,insert,delete on public.anonymous_meal_reservations to service_role;
create function public.guard_anonymous_meal()returns trigger
language plpgsql security definer set search_path=public,pg_temp as $$
begin
 if tg_op='UPDATE' and new.user_id<>old.user_id then
  if public.is_anonymous_user(old.user_id)or public.is_anonymous_user(new.user_id)then
   raise exception 'Anonymous meal ownership is fixed' using errcode='42501';
  end if;
 end if;
 if public.is_anonymous_user(new.user_id)then
  if new.visibility is distinct from 'only_me'then
   raise exception 'Join before sharing a meal' using errcode='42501';
  end if;
  if tg_op='INSERT'then
   insert into public.anonymous_meal_reservations(user_id,post_id)values(new.user_id,new.id)
    on conflict(user_id)do nothing;
   if not found then
    raise exception 'Anonymous meal limit reached' using errcode='42501';
   end if;
  end if;
 end if;
 return new;
end$$;
-- Run after the existing default-visibility trigger, including service-role writes.
create trigger z_anonymous_meal_guard before insert or update on public.posts
 for each row execute function public.guard_anonymous_meal();
create function public.guard_anonymous_follow()returns trigger
language plpgsql security definer set search_path=public,pg_temp as $$
begin
 if public.is_anonymous_user(new.follower_id)or public.is_anonymous_user(new.followee_id)then
  raise exception 'Join before following people' using errcode='42501';
 end if;
 return new;
end$$;
create trigger anonymous_follow_guard before insert or update on public.follows
 for each row execute function public.guard_anonymous_follow();
create function public.guard_anonymous_share()returns trigger
language plpgsql security definer set search_path=public,pg_temp as $$
begin
 if exists(select 1 from public.posts where id=new.post_id and public.is_anonymous_user(user_id))then
  raise exception 'Join before sharing a meal' using errcode='42501';
 end if;
 return new;
end$$;
create trigger anonymous_share_guard before insert or update on public.meal_share_links
 for each row execute function public.guard_anonymous_share();

-- Keep existing hourly behavior for joined accounts. Guest counters never age out.
alter table public.user_call_hits drop constraint user_call_hits_route_check;
alter table public.user_call_hits add constraint user_call_hits_route_check
 check(route in('label','transcribe','fdc_search','fdc_barcode','post','correct','drink_identify','model','cancel'));
create or replace function public.user_hit(p_user_id uuid,p_route text)returns boolean
language plpgsql security definer set search_path=public,pg_temp as $$
declare v_limit integer;v_hits integer;
begin
 if public.is_anonymous_user(p_user_id)then
  v_limit:=case p_route when 'post'then 1 when 'model'then 8 when 'label'then 1
   when 'transcribe'then 1 when 'fdc_search'then 10 when 'fdc_barcode'then 2
   when 'correct'then 0 when 'drink_identify'then 0 when 'cancel'then 8 end;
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
  when 'post'then 40 when 'correct'then 100 when 'drink_identify'then 120 end;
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

create function public.joined_uid()returns uuid
language sql stable security definer set search_path=public,pg_temp as $$
 select u.id from auth.users u join public.profiles p on p.id=u.id
 where u.id=auth.uid()and not u.is_anonymous and p.handle is not null
$$;
revoke all on function public.joined_uid()from public,anon;
grant execute on function public.joined_uid()to authenticated,service_role;

-- Joined identity gate; public signed-out projection remains available.
create or replace function public.search_social_people(p_query text)
returns table(handle text,avatar_url text,display_name text)
language plpgsql security definer set search_path=public,pg_temp as $$
declare viewer uuid:=public.joined_uid(); query text:=btrim(p_query); escaped text;
  bucket timestamptz:=date_trunc('minute',clock_timestamp());
begin
  if viewer is null then return;end if;
  if query is null or char_length(query) not between 1 and 80 then
    raise exception 'Search requires 1 to 80 characters' using errcode='22023';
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
    else '/a/'||p.avatar_media_id::text||'_'||p.avatar_secret||'.webp' end,p.display_name
    from public.profiles p
    where p.handle is not null and not public.is_anonymous_user(p.id) and (lower(p.handle) like '%'||escaped||'%' escape chr(92)
      or lower(p.display_name) like '%'||escaped||'%' escape chr(92))
    order by case when p.handle=query then 0
      when lower(p.handle)=lower(query) then 1
      when lower(p.handle) like escaped||'%' escape chr(92) then 2 else 3 end,
      p.handle collate "C"
    limit 20;
end $$;

-- Joined identity gate; public signed-out projection remains available.
create or replace function public.social_profiles(p_ids uuid[])
returns table(id uuid,handle text,avatar_url text)
language plpgsql stable security definer set search_path=public,pg_temp as $$
begin
  if public.joined_uid() is null then return;end if;
  if cardinality(p_ids)>50 then
    raise exception 'At most 50 people per request' using errcode='22023';
  end if;
  return query select p.id,p.handle,case when p.avatar_media_id is null then null
    else '/a/'||p.avatar_media_id::text||'_'||p.avatar_secret||'.webp' end
  from public.profiles p where p.id=any(p_ids) and p.handle is not null and not public.is_anonymous_user(p.id);
end $$;

-- Joined identity gate; public signed-out projection remains available.
create or replace function public.social_lists(p_handle text)
returns table(direction text,handle text,avatar_url text)
language plpgsql stable security definer set search_path=public,pg_temp as $$
declare person uuid;
begin
  if public.joined_uid() is null then return;end if;
  person:=public.resolve_social_handle(p_handle);
  if person is null or not (person=public.joined_uid() or exists(
    select 1 from public.follows f where f.follower_id=public.joined_uid()
      and f.followee_id=person and f.status='accepted')) then return;end if;
  return query select case when f.followee_id=person then 'followers' else 'following' end,
    p.handle,case when p.avatar_media_id is null then null
      else '/a/'||p.avatar_media_id::text||'_'||p.avatar_secret||'.webp' end
    from public.follows f join public.profiles p
      on p.id=case when f.followee_id=person then f.follower_id else f.followee_id end
    where f.status='accepted' and person in(f.followee_id,f.follower_id)
    order by 1,p.handle collate "C";
end $$;

-- Joined identity gate; public signed-out projection remains available.
create or replace function public.social_counts(p_handle text)
returns table(followers bigint,following bigint,meals bigint)
language plpgsql stable security definer set search_path=public,pg_temp as $$
declare person uuid;
begin
  if public.joined_uid() is null then return;end if;
  person:=public.resolve_social_handle(p_handle);
  if person is null then return;end if;
  return query select
    (select count(*) from public.follows f where f.followee_id=person and f.status='accepted'),
    (select count(*) from public.follows f where f.follower_id=person and f.status='accepted'),
    (select count(*) from public.posts meal where meal.user_id=person and meal.deleted_at is null and meal.status='ready');
end $$;

-- Joined identity gate; public signed-out projection remains available.
create or replace function public.social_person(p_handle text)
returns table(handle text,avatar_url text,followers bigint,following bigint,meals bigint,follow_state text,display_name text)
language plpgsql stable security definer set search_path=public,pg_temp as $$
declare person uuid;
begin
 if public.joined_uid() is null then return;end if;
 person:=public.resolve_social_handle(p_handle);if person is null then return;end if;
 return query select p.handle,case when p.avatar_media_id is null then null
   else '/a/'||p.avatar_media_id::text||'_'||p.avatar_secret||'.webp' end,
   c.followers,c.following,c.meals,case when person=public.joined_uid() then 'self'
   else(select f.status from public.follows f where f.follower_id=public.joined_uid() and f.followee_id=person)end,p.display_name
 from public.profiles p cross join public.social_counts(p_handle)c where p.id=person;
end $$;

-- Joined identity gate; public signed-out projection remains available.
create or replace function public.social_connections()
returns table(handle text,avatar_url text,direction text,status text)
language sql stable security definer set search_path=public,pg_temp as $$
  select p.handle,case when p.avatar_media_id is null then null
    else '/a/'||p.avatar_media_id::text||'_'||p.avatar_secret||'.webp' end,
    case when f.follower_id=public.joined_uid() then 'outgoing' else 'incoming' end,f.status
  from public.follows f join public.profiles p
    on p.id=case when f.follower_id=public.joined_uid() then f.followee_id else f.follower_id end
  where public.joined_uid() is not null and public.joined_uid() in(f.follower_id,f.followee_id)
  order by f.created_at desc,p.handle
$$;

-- Joined identity gate; public signed-out projection remains available.
create or replace function public.request_social_follow(p_handle text) returns text
language plpgsql security definer set search_path=public,pg_temp as $$
declare person uuid; result text;
begin
  if public.joined_uid() is null then raise exception 'Sign in required' using errcode='42501';end if;
  person:=public.resolve_social_handle(p_handle);
  if person is null then raise exception 'Person not found' using errcode='P0002';end if;
  if person=public.joined_uid() then raise exception 'Cannot follow yourself' using errcode='22023';end if;
  insert into public.follows(follower_id,followee_id)
    values(public.joined_uid(),person) on conflict(follower_id,followee_id)do nothing;
  select f.status into result from public.follows f
    where f.follower_id=public.joined_uid() and f.followee_id=person;
  return result;
end $$;

-- Joined identity gate; public signed-out projection remains available.
create or replace function public.act_social_follow(p_handle text,p_action text) returns boolean
language plpgsql security definer set search_path=public,pg_temp as $$
declare person uuid;
begin
  if public.joined_uid() is null then raise exception 'Sign in required' using errcode='42501';end if;
  person:=public.resolve_social_handle(p_handle);
  if person is null then return false;end if;
  if p_action='approve' then
    update public.follows set status='accepted' where follower_id=person
      and followee_id=public.joined_uid() and status='pending';
  elsif p_action in('decline','remove') then
    delete from public.follows where follower_id=person and followee_id=public.joined_uid()
      and status=case when p_action='decline' then 'pending' else 'accepted' end;
  elsif p_action in('cancel','unfollow') then
    delete from public.follows where follower_id=public.joined_uid() and followee_id=person
      and status=case when p_action='cancel' then 'pending' else 'accepted' end;
  else raise exception 'Unknown follow action' using errcode='22023';
  end if;
  return found;
end $$;

-- Joined identity gate; public signed-out projection remains available.
create or replace function public.read_social_cards(
  p_post_id uuid default null,p_before_eaten timestamptz default null,
  p_before_id uuid default null,p_limit integer default 20,p_author_handle text default null
) returns setof jsonb
language plpgsql stable security definer set search_path=public,pg_temp as $$
declare authorized_ids uuid[]; filter_author uuid;
begin
  if public.joined_uid() is null then return;end if;
  if p_author_handle is not null then
    if p_post_id is not null then raise exception 'Choose a meal or an author' using errcode='22023';end if;
    filter_author:=public.resolve_social_handle(p_author_handle);if filter_author is null then return;end if;
  end if;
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
          where p_post_id is null and f.follower_id=public.joined_uid() and f.status='accepted'
            and (p_author_handle is null or meal.user_id=filter_author)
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
      'url','/p/'||m.id::text||'_'||m.photo_secret||'_v2_1080.webp',
      'width',m.width,'height',m.height,'not_eaten',m.not_eaten
    )order by m.position,m.id)from public.post_media m
      where m.post_id=meal.id and m.kind='photo'),'[]'::jsonb),
    'items',coalesce((select jsonb_agg(jsonb_build_object(
      'id',i.id,'name',i.name,'source_ref',case when starts_with(n.source_ref,'unavailable:unknown_cocktail:') or n.source_ref='unavailable:wine_label_unreadable' or starts_with(n.source_ref,'unavailable:wine_label_unreadable:') then n.source_ref else null end,
      'resolution',case when n.resolution is null then null else jsonb_build_object(
        'name',n.resolution->'name','displayName',n.resolution->'displayName') end,'portion_text',i.portion_text,'portion_grams',i.portion_grams,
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

-- Joined identity gate; public signed-out projection remains available.
create or replace function public.public_follow_suggestions(p_share_code text default null) returns setof jsonb
language plpgsql stable security definer set search_path=public,pg_temp as $$
declare viewer uuid:=public.joined_uid(); sharer uuid; selected_ids uuid[];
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

create or replace function public.replace_meal_share_link(p_post_id uuid,p_user_id uuid,p_sha256 text,p_ciphertext text,p_key_version text,p_show_name boolean) returns boolean
language plpgsql security definer set search_path=public,pg_temp as $$
begin
 if public.is_anonymous_user(p_user_id)then raise exception 'Join before sharing a meal' using errcode='42501';end if;
  if p_user_id is null or p_show_name is null or p_sha256 is null or p_sha256 !~ '^[a-f0-9]{64}$'
    or p_ciphertext is null or p_ciphertext !~ '^[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]{51}$'
    or p_key_version is null or p_key_version !~ '^v[1-9][0-9]{0,3}$' then
    raise exception 'Invalid share link' using errcode='22023';
  end if;
  perform 1 from public.posts where id=p_post_id and user_id=p_user_id
    and deleted_at is null and status='ready' for update;
  if not found then return false;end if;
  insert into public.meal_share_links(post_id,secret_sha256,encrypted_secret,cipher_key_version,show_name)
    values(p_post_id,p_sha256,p_ciphertext,p_key_version,p_show_name)
    on conflict(post_id)do update set secret_sha256=excluded.secret_sha256,
      encrypted_secret=excluded.encrypted_secret,cipher_key_version=excluded.cipher_key_version,
      show_name=excluded.show_name,enabled=true,replaced_at=now();
  return true;
end $$;

create or replace function public.configure_meal_share_link(p_post_id uuid,p_user_id uuid,p_enabled boolean,p_show_name boolean) returns boolean
language plpgsql security definer set search_path=public,pg_temp as $$
begin
 if public.is_anonymous_user(p_user_id)then raise exception 'Join before sharing a meal' using errcode='42501';end if;
  if p_user_id is null or p_enabled is null or p_show_name is null then
    raise exception 'Invalid share link' using errcode='22023';
  end if;
  perform 1 from public.posts where id=p_post_id and user_id=p_user_id
    and deleted_at is null for update;
  if not found then return false;end if;
  -- An ended link cannot be revived; creating a new one is explicit replace.
  update public.meal_share_links set enabled=p_enabled,show_name=p_show_name,
    encrypted_secret=case when p_enabled then encrypted_secret else null end,
    cipher_key_version=case when p_enabled then cipher_key_version else null end
    where post_id=p_post_id and (not p_enabled or enabled);
  return found;
end $$;

revoke all on function public.guard_anonymous_profile(),public.initialize_anonymous_profile(),public.guard_anonymous_meal(),public.guard_anonymous_follow(),public.guard_anonymous_share()from public,anon,authenticated,service_role;
-- Worker identity is derived from its committed post, not a browser owner id.
create function public.consume_anonymous_model_call(p_post_id uuid)returns boolean
language plpgsql security definer set search_path=public,pg_temp as $$
declare person uuid;
begin
 select user_id into person from public.posts where id=p_post_id and deleted_at is null;
 if not found then raise exception 'Active meal required' using errcode='42501';end if;
 return public.user_hit(person,'model');
end$$;
revoke all on function public.consume_anonymous_model_call(uuid)from public,anon,authenticated;
grant execute on function public.consume_anonymous_model_call(uuid)to service_role;
create function public.anonymous_model_identity(p_post_id uuid)returns boolean
language sql stable security definer set search_path=public,pg_temp as $$
 select public.is_anonymous_user(user_id)from public.posts where id=p_post_id and deleted_at is null
$$;
revoke all on function public.anonymous_model_identity(uuid)from public,anon,authenticated;
grant execute on function public.anonymous_model_identity(uuid)to service_role;

-- Known owned receipts reconcile freely; only new tombstones spend admission.
create or replace function public.cancel_food_operation(p_operation_id uuid,p_user_id uuid)
returns uuid language plpgsql security definer set search_path=public,pg_temp as $$
declare receipt public.food_post_operations;
begin
 if p_operation_id is null or p_user_id is null then raise exception 'Invalid food operation' using errcode='22023';end if;
 perform pg_advisory_xact_lock(hashtextextended('food-operation:'||p_operation_id::text,0));
 select * into receipt from public.food_post_operations where operation_id=p_operation_id for update;
 if found then
  if receipt.user_id<>p_user_id then raise exception 'Food operation not found' using errcode='42501';end if;
  if receipt.post_id is not null then update public.posts set deleted_at=coalesce(deleted_at,now()) where id=receipt.post_id and user_id=p_user_id;end if;
  update public.food_post_operations set cancelled=true where operation_id=p_operation_id;
  return receipt.post_id;
 end if;
 if public.is_anonymous_user(p_user_id)and not public.user_hit(p_user_id,'cancel')then
  raise exception 'Anonymous cancellation limit reached' using errcode='PT403';
 end if;
 insert into public.food_post_operations(operation_id,user_id,request_key,cancelled)values(p_operation_id,p_user_id,repeat('0',64),true);
 return null;
end $$;
commit;
