begin;
set local lock_timeout='1s';
set local statement_timeout='5s';

-- Round 49 (PM ruling, Dec 13): official example accounts cannot be followed,
-- enabled or not, so example meals never fill anyone's Home.
create function public.is_official_example_account(p_user_id uuid) returns boolean
language sql stable security definer set search_path=public,pg_temp as $$
  select exists(select 1 from public.official_example_accounts a where a.user_id=p_user_id)
$$;
revoke all on function public.is_official_example_account(uuid) from public,anon,authenticated;

-- Follows of an example account, accepted or still pending, are removed: those that exist now, and any of an
-- account registered as an example later. A follow left behind would keep example meals in the Following feed
-- and in follower counts, and the guard below would leave a pending request stuck.
create function public.drop_example_follows() returns trigger
language plpgsql security definer set search_path=public,pg_temp as $$
begin
  delete from public.follows where followee_id=new.user_id;
  return null;
end $$;
revoke all on function public.drop_example_follows() from public,anon,authenticated;
create trigger example_drops_follows after insert or update of user_id on public.official_example_accounts
  for each row execute function public.drop_example_follows();
delete from public.follows f using public.official_example_accounts a where f.followee_id=a.user_id;

-- Every follow write (the follow RPC, share attribution, any later path) passes here.
create function public.guard_example_follow() returns trigger
language plpgsql security definer set search_path=public,pg_temp as $$
begin
  if public.is_official_example_account(new.followee_id) then
    raise exception 'Example accounts cannot be followed' using errcode='42501';
  end if;
  return new;
end $$;
revoke all on function public.guard_example_follow() from public,anon,authenticated;
create trigger example_follow_guard before insert or update on public.follows
  for each row execute function public.guard_example_follow();

-- Share attribution skips an example sharer instead of failing the landing.
create or replace function public.capture_share_attribution(p_viewer uuid,p_hash text,p_private_hash text default null)returns text
language plpgsql security definer set search_path=public,pg_temp set lock_timeout='1s' as $$
declare token public.share_tokens;inserted integer;
begin
 if not exists(select 1 from auth.users u join public.profiles p on p.id=u.id where u.id=p_viewer and not u.is_anonymous and p.handle is not null)then return 'pending';end if;
 select * into token from public.share_tokens where hash=p_hash and created_at>statement_timestamp()-interval '720 hours';
 if not found or token.sharer_id=p_viewer then return 'ignored';end if;
 if not exists(select 1 from auth.users u join public.profiles p on p.id=u.id where u.id=token.sharer_id and not u.is_anonymous and p.handle is not null)then return 'ignored';end if;
 if public.is_official_example_account(token.sharer_id)then return 'ignored';end if;
 if token.target_private then
  if p_private_hash is distinct from token.link_sha256 or not exists(select 1 from public.meal_share_links l join public.posts p on p.id=l.post_id where p.id=token.target_id and p.user_id=token.sharer_id and p.deleted_at is null and p.status='ready'and l.enabled and l.show_name and l.secret_sha256=token.link_sha256)then return 'ignored';end if;
 else
  if p_private_hash is not null or not exists(select 1 from public.posts where user_id=token.sharer_id and visibility='everyone'and status='ready'and deleted_at is null)then return 'ignored';end if;
  if token.target_kind='meal'and not exists(select 1 from public.posts where id=token.target_id and visibility='everyone'and status='ready'and deleted_at is null)then return 'ignored';end if;
  if token.target_kind='profile'and not exists(select 1 from public.profiles where id=token.target_id and handle is not null)then return 'ignored';end if;
 end if;
 insert into public.share_attributions(new_user_id,sharer_id,token_hash,target_kind,target_id,target_private,link_sha256)
 values(p_viewer,token.sharer_id,token.hash,token.target_kind,token.target_id,token.target_private,token.link_sha256)
 on conflict(new_user_id)do nothing;
 get diagnostics inserted=row_count;

 -- Use the token from this verified auth handoff, not the viewer's first-attribution receipt.
 perform pg_advisory_xact_lock(hashtextextended('share-follow:'||p_viewer::text||':'||token.sharer_id::text,0));
 if not exists(
  select 1 from public.share_follow_opt_outs
  where follower_id=p_viewer and followee_id=token.sharer_id
 ) then
  insert into public.follows(follower_id,followee_id,status)
  values(p_viewer,token.sharer_id,'accepted')
  on conflict(follower_id,followee_id) do update set status='accepted'
  where follows.status='pending';
 end if;

 return case when inserted=1 then 'captured'else 'already'end;
end$$;

-- The person reads say whether the account is an official example, so the
-- profile shows the mark and no follow path. The row type changes: drop, recreate,
-- and restore the same grants.
drop function public.social_person(text);
create function public.social_person(p_handle text)
returns table(handle text,avatar_url text,followers bigint,following bigint,meals bigint,follow_state text,display_name text,example boolean)
language plpgsql stable security definer set search_path=public,pg_temp as $$
declare person uuid;
begin
 if public.joined_uid() is null then return;end if;
 person:=public.resolve_social_handle(p_handle);if person is null then return;end if;
 return query select p.handle,case when p.avatar_media_id is null then null
   else '/a/'||p.avatar_media_id::text||'_'||p.avatar_secret||'.webp' end,
   c.followers,c.following,c.meals,case when person=public.joined_uid() then 'self'
   else(select f.status from public.follows f where f.follower_id=public.joined_uid() and f.followee_id=person)end,p.display_name,
   public.is_official_example_account(person)
 from public.profiles p cross join public.social_counts(p_handle)c where p.id=person;
end $$;
revoke all on function public.social_person(text) from public,anon;
grant execute on function public.social_person(text) to authenticated;

drop function public.read_public_profile_person(text);
create function public.read_public_profile_person(p_handle text)
returns table(handle text,avatar_url text,followers bigint,following bigint,meals bigint,follow_state text,display_name text,example boolean)
language sql stable security definer set search_path=public,pg_temp as $$
  select p.handle,case when p.avatar_media_id is null then null
    else '/a/'||p.avatar_media_id::text||'_'||p.avatar_secret||'.webp' end,
    (select count(*) from public.follows f where f.followee_id=p.id and f.status='accepted'),
    (select count(*) from public.follows f where f.follower_id=p.id and f.status='accepted'),
    (select count(*) from public.posts m where m.user_id=p.id and m.status='ready'
      and m.deleted_at is null and m.visibility='everyone'),
    null::text,p.display_name,public.is_official_example_account(p.id)
  from public.profiles p where p.id=public.resolve_social_handle(p_handle)
$$;
revoke all on function public.read_public_profile_person(text) from public,anon,authenticated;
grant execute on function public.read_public_profile_person(text) to anon,authenticated;

drop function public.search_social_people(text);
create function public.search_social_people(p_query text)
returns table(handle text,avatar_url text,display_name text,example boolean)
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
    else '/a/'||p.avatar_media_id::text||'_'||p.avatar_secret||'.webp' end,p.display_name,
    public.is_official_example_account(p.id)
    from public.profiles p
    where p.handle is not null and not public.is_anonymous_user(p.id) and (lower(p.handle) like '%'||escaped||'%' escape chr(92)
      or lower(p.display_name) like '%'||escaped||'%' escape chr(92))
    order by case when p.handle=query then 0
      when lower(p.handle)=lower(query) then 1
      when lower(p.handle) like escaped||'%' escape chr(92) then 2 else 3 end,
      p.handle collate "C"
    limit 20;
end $$;
revoke all on function public.search_social_people(text) from public,anon;
grant execute on function public.search_social_people(text) to authenticated;

notify pgrst, 'reload schema';
commit;
