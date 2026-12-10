-- Bounded, persistent forward progress through expired guests, including busy rows.
begin;
create table public.anonymous_expiry_scan (
 singleton boolean primary key default true check(singleton),
 last_created_at timestamptz not null default '-infinity',
 last_id uuid not null default '00000000-0000-0000-0000-000000000000',
 updated_at timestamptz not null default now()
);
insert into public.anonymous_expiry_scan(singleton) values(true);
alter table public.anonymous_expiry_scan enable row level security;
revoke all on public.anonymous_expiry_scan from public,anon,authenticated,service_role;
-- Auth tables are provider-owned. No Auth-schema DDL is required for this fix.
-- The existing cron statement timeout bounds lookup work; population scaling
-- remains an operational limit rather than an unverified index privilege.
create or replace function public.purge_expired_anonymous_users() returns jsonb
language plpgsql security definer set search_path=public,pg_temp as $$
declare
 candidate record; scan_created timestamptz; scan_id uuid;
 inspected integer:=0; skipped_identity integer:=0; skipped_profile integer:=0; skipped_jobs integer:=0; prefix_id uuid; avatar_id uuid; paths jsonb;
 counted bigint; deleted_users integer:=0; deleted_posts integer:=0; queued_media integer:=0;
 post_count integer; locked_jobs uuid[]; expected_jobs integer;
begin
 -- Serialize cursor updates without waiting behind another invocation.
 select last_created_at,last_id into scan_created,scan_id
 from public.anonymous_expiry_scan where singleton for update skip locked;
 if not found then
  return jsonb_build_object('eligibleBefore',null,'deletedUsers',0,'deletedPosts',0,'queuedMedia',0,'busy',true);
 end if;
 select public.count_expired_anonymous_users() into counted;
 -- Two bounded keyset slices wrap around the persisted position. Every attempt,
 -- including a busy Auth/profile/job row, advances it. Delete at most ten and
 -- inspect at most one hundred; busy prefixes cannot starve a later account.
 for candidate in
  select u.* from (
   (select 0 as phase,a.* from auth.users a
    where is_anonymous and created_at < now()-interval '7 days'
     and (created_at,id)>(scan_created,scan_id)
    order by created_at,id limit 100)
   union all
   (select 1 as phase,a.* from auth.users a
    where is_anonymous and created_at < now()-interval '7 days'
     and (created_at,id)<=(scan_created,scan_id)
    order by created_at,id limit 100)
  ) u order by phase,created_at,id limit 100
 loop
  exit when deleted_users>=10;
  inspected:=inspected+1;
  update public.anonymous_expiry_scan set last_created_at=candidate.created_at,
   last_id=candidate.id,updated_at=now() where singleton;
  -- Revalidate under the Auth lock. Conversion wins if it committed first.
  perform 1 from auth.users where id=candidate.id and is_anonymous
   and created_at < now()-interval '7 days' for update skip locked;
  if not found then skipped_identity:=skipped_identity+1;continue;end if;
  -- Block new owned posts/drafts while gathering their paths.
  perform 1 from public.profiles where id=candidate.id for update skip locked;
  if not found and exists(select 1 from public.profiles where id=candidate.id) then
   skipped_profile:=skipped_profile+1;continue;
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
  if cardinality(locked_jobs)<>expected_jobs then skipped_jobs:=skipped_jobs+1;continue;end if;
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
 return jsonb_build_object('eligibleBefore',counted,'deletedUsers',deleted_users,'deletedPosts',deleted_posts,'queuedMedia',queued_media,
  'inspected',inspected,'skippedIdentity',skipped_identity,'skippedProfile',skipped_profile,'skippedJobs',skipped_jobs,'busy',false);
end $$;
-- Existing function owner, SECDEF, ACL and hourly 1s-lock/10s-statement cron
-- command remain; replacing the body does not activate anonymous sign-ins.
notify pgrst,'reload schema';
commit;
