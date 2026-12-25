-- #2018: approve a follow request and follow back. Apply before the app that offers it; the version before it keeps working.
begin;
set local lock_timeout='1s';
set local statement_timeout='30s';
-- Who said no: the person asked (declined, removed) or the follower (unfollowed). Older rows don't say.
alter table public.share_follow_opt_outs add column written_by uuid;
CREATE OR REPLACE FUNCTION public.act_social_follow(p_handle text, p_action text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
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
    insert into public.share_follow_opt_outs(follower_id,followee_id,written_by) values(person,viewer,viewer)
    on conflict(follower_id,followee_id) do update set written_by=excluded.written_by;
    return true;
  elsif p_action='cancel' then
    delete from public.follows where follower_id=viewer and followee_id=person and status='pending';
  elsif p_action='unfollow' then
    perform pg_advisory_xact_lock(hashtextextended('share-follow:'||viewer::text||':'||person::text,0));
    delete from public.follows where follower_id=viewer and followee_id=person and status='accepted';
    if not found then return false; end if;
    insert into public.share_follow_opt_outs(follower_id,followee_id,written_by) values(viewer,person,viewer)
    on conflict(follower_id,followee_id) do update set written_by=excluded.written_by;
    return true;
  else raise exception 'Unknown follow action' using errcode='22023';
  end if;
  return found;
end $function$;

-- How p_viewer may follow p_person back: 'at_once', or 'request' when p_person once said no to them. A row without a writer counts as that no.
create function public.follow_back_mode(p_viewer uuid,p_person uuid) returns text
language sql stable security definer set search_path=public,pg_temp as $$
 select case when exists(select 1 from public.share_follow_opt_outs o where o.follower_id=p_viewer and o.followee_id=p_person
  and o.written_by is distinct from p_viewer) then 'request' else 'at_once' end
$$;
revoke all on function public.follow_back_mode(uuid,uuid) from public,anon,authenticated,service_role;

-- Both directions of a pair, always in the same order, so two people approving each other never wait in a circle.
create function public.lock_follow_pair(p_one uuid,p_two uuid) returns void
language plpgsql security definer set search_path=public,pg_temp as $$
begin
 perform pg_advisory_xact_lock(hashtextextended('share-follow:'||least(p_one,p_two)::text||':'||greatest(p_one,p_two)::text,0));
 perform pg_advisory_xact_lock(hashtextextended('share-follow:'||greatest(p_one,p_two)::text||':'||least(p_one,p_two)::text,0));
 perform 1 from public.follows where (follower_id,followee_id) in((p_one,p_two),(p_two,p_one)) order by follower_id for update;
end $$;
revoke all on function public.lock_follow_pair(uuid,uuid) from public,anon,authenticated,service_role;

-- #2018: approve a request and, if asked, follow back in the same step. p_follow_back is what the button said: null, 'at_once' or
-- 'request'. If that no longer holds, only the approval is written, so nothing happens that the button didn't say.
create function public.approve_follow(p_handle text,p_follow_back text default null) returns text
language plpgsql security definer set search_path=public,pg_temp as $$
declare viewer uuid:=public.joined_uid();person uuid;mine text;
begin
 if viewer is null then raise exception 'Sign in required' using errcode='42501';end if;
 if p_follow_back is not null and p_follow_back not in('at_once','request') then raise exception 'Unknown follow back' using errcode='22023';end if;
 person:=public.resolve_social_handle(p_handle);
 if person is null or person=viewer then return 'not_waiting';end if;
 perform public.lock_follow_pair(viewer,person);
 update public.follows set status='accepted' where follower_id=person and followee_id=viewer and status='pending';
 if not exists(select 1 from public.follows where follower_id=person and followee_id=viewer and status='accepted') then
  -- A withdrawal leaves nothing behind. A no from either side does, and then nobody may be told that the asker withdrew.
  return case when exists(select 1 from public.share_follow_opt_outs where follower_id=person and followee_id=viewer) then 'not_waiting' else 'gone' end;
 end if;
 select status into mine from public.follows where follower_id=viewer and followee_id=person;
 if mine='accepted' then return 'approved_and_following';end if;
 if p_follow_back is null then return 'approved';end if;
 if p_follow_back<>public.follow_back_mode(viewer,person) then return 'approved_but_changed';end if;
 if p_follow_back='request' then
  insert into public.follows(follower_id,followee_id) values(viewer,person) on conflict(follower_id,followee_id) do nothing;
  return 'approved_and_requested';
 end if;
 insert into public.follows(follower_id,followee_id,status) values(viewer,person,'accepted')
 on conflict(follower_id,followee_id) do update set status='accepted',created_at=now();
 return 'approved_and_following';
end $$;

-- Following back later. At once only while they follow the viewer now; otherwise nothing is written and the page asks in the ordinary way.
create function public.follow_back(p_handle text) returns text
language plpgsql security definer set search_path=public,pg_temp as $$
declare viewer uuid:=public.joined_uid();person uuid;
begin
 if viewer is null then raise exception 'Sign in required' using errcode='42501';end if;
 person:=public.resolve_social_handle(p_handle);
 if person is null or person=viewer then return 'changed';end if;
 perform public.lock_follow_pair(viewer,person);
 if exists(select 1 from public.follows where follower_id=viewer and followee_id=person and status='accepted') then return 'accepted';end if;
 if not exists(select 1 from public.follows where follower_id=person and followee_id=viewer and status='accepted')
  or public.follow_back_mode(viewer,person)<>'at_once' then return 'changed';end if;
 insert into public.follows(follower_id,followee_id,status) values(viewer,person,'accepted')
 on conflict(follower_id,followee_id) do update set status='accepted',created_at=now();
 return 'accepted';
end $$;
revoke all on function public.approve_follow(text,text),public.follow_back(text) from public,anon,service_role;
grant execute on function public.approve_follow(text,text),public.follow_back(text) to authenticated;

-- Everything Home and Notifications show about follows. 'asked': waits for the viewer. 'approved': the viewer approved it. 'answered': the viewer's own
-- request was approved. theirs/mine say what the other direction is: 'back' (followed back since), 'already' (from before), 'pending' or null. An asker whose
-- request was approved without a follow back gets null, the same as if nobody had been offered one.
create function public.follow_news() returns table(kind text,handle text,avatar_url text,display_name text,meals bigint,joined text,happened_at timestamptz,other_way text,follow_back text)
language sql stable security definer set search_path=public,pg_temp as $$
 with me as(select public.joined_uid() as id),
 waiting as(select f.follower_id as person,'asked'::text as kind,f.created_at as at from public.follows f,me where f.followee_id=me.id and f.status='pending' order by f.created_at desc,f.follower_id limit 50),
 -- A follow back is written accepted at once, so only a request that waited was approved.
 answered as(select case when f.followee_id=me.id then f.follower_id else f.followee_id end as person,case when f.followee_id=me.id then 'approved' else 'answered' end as kind,f.accepted_at as at
  from public.follows f,me where me.id in(f.followee_id,f.follower_id) and f.status='accepted' and f.accepted_at>f.created_at and f.accepted_at>now()-interval '30 days' order by f.accepted_at desc,1 limit 20)
 select n.kind,p.handle,case when p.avatar_media_id is null then null else '/a/'||p.avatar_media_id::text||'_'||p.avatar_secret||'.webp' end,p.display_name,
  case when n.kind='asked' then(select count(*) from public.posts meal join public.shown_meals shown on shown.id=meal.id where meal.user_id=n.person and meal.deleted_at is null
   and(meal.visibility='everyone' or meal.visibility='followers' and o.status='accepted'))end,case when n.kind='asked' then to_char(p.created_at at time zone 'UTC','YYYY-MM')end,n.at,
  case when o.status='accepted' then case when n.kind<>'asked' and o.accepted_at>=n.at then 'back' else 'already' end when n.kind<>'answered' then o.status end,
  case when n.kind<>'answered' then public.follow_back_mode(me.id,n.person)end
 from me cross join(select * from waiting union all select * from answered)n join public.profiles p on p.id=n.person
 left join public.follows o on o.follower_id=case when n.kind='answered' then n.person else me.id end and o.followee_id=case when n.kind='answered' then me.id else n.person end
 order by n.at desc,p.handle
$$;
revoke all on function public.follow_news() from public,anon,service_role;
grant execute on function public.follow_news() to authenticated;

drop function public.social_lists(text);
CREATE OR REPLACE FUNCTION public.social_lists(p_handle text)
 RETURNS TABLE(direction text, handle text, avatar_url text, display_name text, my_follow text, follow_back text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare person uuid;
begin
  if public.joined_uid() is null then return;end if;
  person:=public.resolve_social_handle(p_handle);
  if person is null or not (person=public.joined_uid() or exists(
    select 1 from public.follows f where f.follower_id=public.joined_uid()
      and f.followee_id=person and f.status='accepted')) then return;end if;
  return query select case when f.followee_id=person then 'followers' else 'following' end,
    p.handle,case when p.avatar_media_id is null then null
      else '/a/'||p.avatar_media_id::text||'_'||p.avatar_secret||'.webp' end,p.display_name,
    -- Only on the viewer's own list: how they stand towards each follower.
    case when person=public.joined_uid() and f.followee_id=person then(select mine.status from public.follows mine where mine.follower_id=person and mine.followee_id=p.id)end,
    case when person=public.joined_uid() and f.followee_id=person then public.follow_back_mode(person,p.id)end
    from public.follows f join public.profiles p
      on p.id=case when f.followee_id=person then f.follower_id else f.followee_id end
    where f.status='accepted' and person in(f.followee_id,f.follower_id)
    order by 1,p.handle collate "C";
end $function$;
drop function public.social_person(text);
CREATE OR REPLACE FUNCTION public.social_person(p_handle text)
 RETURNS TABLE(handle text, avatar_url text, followers bigint, following bigint, meals bigint, follow_state text, display_name text, example boolean, follows_you boolean, follow_back text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare person uuid;
begin
 if public.joined_uid() is null then return;end if;
 person:=public.resolve_social_handle(p_handle);if person is null then return;end if;
 return query select p.handle,case when p.avatar_media_id is null then null
   else '/a/'||p.avatar_media_id::text||'_'||p.avatar_secret||'.webp' end,
   c.followers,c.following,c.meals,case when person=public.joined_uid() then 'self'
   else(select f.status from public.follows f where f.follower_id=public.joined_uid() and f.followee_id=person)end,p.display_name,
   public.is_official_example_account(person),
   exists(select 1 from public.follows f where f.follower_id=person and f.followee_id=public.joined_uid() and f.status='accepted'),
   case when exists(select 1 from public.follows f where f.follower_id=person and f.followee_id=public.joined_uid())
    then public.follow_back_mode(public.joined_uid(),person) end
 from public.profiles p cross join public.social_counts(p_handle)c where p.id=person;
end $function$;
revoke all on function public.social_lists(text) from public,anon,service_role;
grant execute on function public.social_lists(text) to authenticated;
revoke all on function public.social_person(text) from public,anon,service_role;
grant execute on function public.social_person(text) to authenticated;
notify pgrst,'reload schema';
commit;
