-- Preserve the recipient-to-sharer relationship without changing ordinary follow requests.
begin;
set local lock_timeout='1s';
set local statement_timeout='5s';

create table public.share_follow_opt_outs (
  follower_id uuid not null references public.profiles(id) on delete cascade,
  followee_id uuid not null references public.profiles(id) on delete cascade,
  primary key(follower_id,followee_id),
  check(follower_id<>followee_id)
);
create index share_follow_opt_outs_followee_idx on public.share_follow_opt_outs(followee_id);
alter table public.share_follow_opt_outs enable row level security;
revoke all on public.share_follow_opt_outs from public,anon,authenticated;

create or replace function public.capture_share_attribution(p_viewer uuid,p_hash text,p_private_hash text default null)returns text
language plpgsql security definer set search_path=public,pg_temp set lock_timeout='1s' as $$
declare token public.share_tokens;inserted integer;
begin
 if not exists(select 1 from auth.users u join public.profiles p on p.id=u.id where u.id=p_viewer and not u.is_anonymous and p.handle is not null)then return 'pending';end if;
 select * into token from public.share_tokens where hash=p_hash and created_at>statement_timestamp()-interval '720 hours';
 if not found or token.sharer_id=p_viewer then return 'ignored';end if;
 if not exists(select 1 from auth.users u join public.profiles p on p.id=u.id where u.id=token.sharer_id and not u.is_anonymous and p.handle is not null)then return 'ignored';end if;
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

create or replace function public.act_social_follow(p_handle text,p_action text) returns boolean
language plpgsql security definer set search_path=public,pg_temp as $$
declare person uuid; viewer uuid:=public.joined_uid();
begin
  if viewer is null then raise exception 'Sign in required' using errcode='42501';end if;
  person:=public.resolve_social_handle(p_handle);
  if person is null then return false;end if;
  if p_action='approve' then
    update public.follows set status='accepted' where follower_id=person
      and followee_id=viewer and status='pending';
  elsif p_action in('decline','remove') then
    perform pg_advisory_xact_lock(hashtextextended('share-follow:'||person::text||':'||viewer::text,0));
    delete from public.follows where follower_id=person and followee_id=viewer
      and status=case when p_action='decline' then 'pending' else 'accepted' end;
    if not found then return false; end if;
    -- Keep the followee's decision even though the relationship row is removed.
    insert into public.share_follow_opt_outs(follower_id,followee_id) values(person,viewer)
    on conflict(follower_id,followee_id) do nothing;
    return true;
  elsif p_action='cancel' then
    delete from public.follows where follower_id=viewer and followee_id=person and status='pending';
  elsif p_action='unfollow' then
    perform pg_advisory_xact_lock(hashtextextended('share-follow:'||viewer::text||':'||person::text,0));
    delete from public.follows where follower_id=viewer and followee_id=person and status='accepted';
    if not found then return false; end if;
    insert into public.share_follow_opt_outs(follower_id,followee_id) values(viewer,person)
    on conflict(follower_id,followee_id) do nothing;
    return true;
  else raise exception 'Unknown follow action' using errcode='22023';
  end if;
  return found;
end $$;

notify pgrst,'reload schema';
commit;
