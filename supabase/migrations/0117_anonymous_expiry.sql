-- Counted guest expiry. Auth identity is locked before any destructive decision;
-- conversion either commits first and is excluded, or follows a deleted user.
begin;
create function public.count_expired_anonymous_users() returns bigint
language sql stable security definer set search_path=public,pg_temp as $$
 select count(*) from auth.users where is_anonymous and created_at < now()-interval '7 days'
$$;
create function public.purge_expired_anonymous_users() returns jsonb
language plpgsql security definer set search_path=public,pg_temp as $$
declare
 candidate auth.users; prefix_id uuid; avatar_id uuid; paths jsonb;
 counted bigint; deleted_users integer:=0; deleted_posts integer:=0; queued_media integer:=0;
 post_count integer; locked_jobs uuid[]; expected_jobs integer;
begin
 -- Count before deletion; the fixed ten-account batch never follows caller IDs.
 select public.count_expired_anonymous_users() into counted;
 for candidate in
  select * from auth.users where is_anonymous and created_at < now()-interval '7 days'
  order by created_at,id limit 10 for update skip locked
 loop
  -- Block new owned posts/drafts while gathering their paths.
  perform 1 from public.profiles where id=candidate.id for update skip locked;
  if not found and exists(select 1 from public.profiles where id=candidate.id) then
   continue;
  end if;
  -- Never wait on a running worker while holding its post. Skip this account
  -- if any job row is busy; the next hourly batch can reconsider it.
  select count(*) into expected_jobs from public.jobs
   where post_id in(select id from public.posts where user_id=candidate.id);
  select coalesce(array_agg(id),array[]::uuid[]) into locked_jobs from(
   select id from public.jobs
   where post_id in(select id from public.posts where user_id=candidate.id)
   order by id for update skip locked
  ) owned_jobs;
  if cardinality(locked_jobs)<>expected_jobs then continue;end if;
  select count(*) into post_count from public.posts where user_id=candidate.id;
  -- Include published, staged and already-deleted meal prefixes. Stored paths
  -- and verified-copy paths are exact known keys, not caller-supplied paths.
  for prefix_id in
   select id from public.posts where user_id=candidate.id
   union select id from public.post_upload_drafts where user_id=candidate.id
   union select post_id from public.anonymous_meal_reservations where user_id=candidate.id
   union select split_part(name,'/',2)::uuid from storage.objects
    where bucket_id='media' and name like candidate.id::text||'/%'
     and split_part(name,'/',2)~'^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
   union select split_part(path,'/',2)::uuid from public.media_r2_copy
    where path like candidate.id::text||'/%'
     and split_part(path,'/',2)~'^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  loop
   select coalesce(jsonb_agg(path),'[]'::jsonb) into paths from(
    select name as path from storage.objects where bucket_id='media' and name like candidate.id::text||'/'||prefix_id::text||'/%'
    union select path from public.media_r2_copy where path like candidate.id::text||'/'||prefix_id::text||'/%'
   ) stored_paths;
   insert into public.jobs(post_id,kind,priority,run_after,payload)
   values(null,'media_cleanup',200,now()+interval '3 hours',
    jsonb_build_object('owner_id',candidate.id,'deleted_post_id',prefix_id,'paths',paths));
   queued_media:=queued_media+1;
  end loop;
  for avatar_id in
   select avatar_media_id from public.profiles where id=candidate.id and avatar_media_id is not null
   union select split_part(name,'/',3)::uuid from storage.objects
    where bucket_id='media' and name like candidate.id::text||'/avatar/%'
     and split_part(name,'/',3)~'^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
   union select split_part(path,'/',3)::uuid from public.media_r2_copy
    where path like candidate.id::text||'/avatar/%'
     and split_part(path,'/',3)~'^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  loop
   insert into public.jobs(post_id,kind,priority,run_after,payload)
   values(null,'media_cleanup',200,now()+interval '3 hours',
    jsonb_build_object('owner_id',candidate.id,'avatar_media_id',avatar_id));
   queued_media:=queued_media+1;
  end loop;
  delete from auth.users where id=candidate.id and is_anonymous and created_at<now()-interval '7 days';
  if not found then raise exception 'Anonymous expiry identity changed';end if;
  deleted_users:=deleted_users+1;deleted_posts:=deleted_posts+post_count;
 end loop;
 return jsonb_build_object('eligibleBefore',counted,'deletedUsers',deleted_users,'deletedPosts',deleted_posts,'queuedMedia',queued_media);
end $$;
revoke all on function public.count_expired_anonymous_users(),public.purge_expired_anonymous_users() from public,anon,authenticated;
grant execute on function public.count_expired_anonymous_users(),public.purge_expired_anonymous_users() to service_role;
select cron.schedule('expire-anonymous-users','17 * * * *',
 $command$begin;set local lock_timeout='1s';set local statement_timeout='10s';select public.purge_expired_anonymous_users();commit;$command$);
notify pgrst,'reload schema';
commit;
