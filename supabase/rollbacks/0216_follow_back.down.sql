-- Undo 0216. The app must no longer offer a follow back. Follows already made stay.
begin;
set local lock_timeout='1s';
set local statement_timeout='30s';
drop function public.follow_news();
drop function public.social_lists(text);
CREATE OR REPLACE FUNCTION public.social_lists(p_handle text)
 RETURNS TABLE(direction text, handle text, avatar_url text)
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
      else '/a/'||p.avatar_media_id::text||'_'||p.avatar_secret||'.webp' end
    from public.follows f join public.profiles p
      on p.id=case when f.followee_id=person then f.follower_id else f.followee_id end
    where f.status='accepted' and person in(f.followee_id,f.follower_id)
    order by 1,p.handle collate "C";
end $function$;
drop function public.social_person(text);
CREATE OR REPLACE FUNCTION public.social_person(p_handle text)
 RETURNS TABLE(handle text, avatar_url text, followers bigint, following bigint, meals bigint, follow_state text, display_name text, example boolean)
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
   public.is_official_example_account(person)
 from public.profiles p cross join public.social_counts(p_handle)c where p.id=person;
end $function$;
revoke all on function public.social_lists(text) from public,anon,service_role;
grant execute on function public.social_lists(text) to authenticated;
revoke all on function public.social_person(text) from public,anon,service_role;
grant execute on function public.social_person(text) to authenticated;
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
end $function$;
drop function public.follow_back(text);
drop function public.approve_follow(text,text);
drop function public.lock_follow_pair(uuid,uuid);
drop function public.follow_back_mode(uuid,uuid);
alter table public.share_follow_opt_outs drop column written_by;
notify pgrst,'reload schema';
commit;
