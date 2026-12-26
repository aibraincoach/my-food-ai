-- #2018: one phone notification for a follow request. Apply before the app that sends it.
begin;
set local lock_timeout='1s';
set local statement_timeout='30s';
-- When a person was last told about a request from another. Kept after a withdrawal, so asking again the same day stays quiet.
create table public.follow_request_notices(
 follower_id uuid not null references public.profiles(id) on delete cascade,
 followee_id uuid not null references public.profiles(id) on delete cascade,
 sent_at timestamptz not null default now(),
 primary key(follower_id,followee_id)
);
create index follow_request_notices_followee on public.follow_request_notices(followee_id);
alter table public.follow_request_notices enable row level security;
revoke all on public.follow_request_notices from public,anon,authenticated,service_role;

-- The people to tell about p_follower's new requests, each at most once in 24 hours. Only a request that still waits counts. The language is the one of
-- the person's last meal: no other place stores one. back: what the phone's buttons may offer.
create function public.claim_follow_notices(p_follower uuid) returns table(person uuid,handle text,locale text,back text)
language sql volatile security definer set search_path=public,pg_temp as $$
 with claimed as(
  insert into public.follow_request_notices as n(follower_id,followee_id)
   select f.follower_id,f.followee_id from public.follows f
   join public.profiles asker on asker.id=f.follower_id and asker.handle is not null
   where f.follower_id=p_follower and f.status='pending' and f.created_at>now()-interval '10 minutes'
    and exists(select 1 from public.push_subscriptions s where s.user_id=f.followee_id)
   order by f.followee_id
  on conflict on constraint follow_request_notices_pkey do update set sent_at=now() where n.sent_at<=now()-interval '24 hours'
  returning n.followee_id)
 select c.followee_id,me.handle,coalesce((select p.author_locale from public.posts p where p.user_id=c.followee_id and p.deleted_at is null order by p.created_at desc limit 1),'en'),
  case when exists(select 1 from public.follows f where f.follower_id=c.followee_id and f.followee_id=p_follower and f.status='accepted') then 'already'
   else public.follow_back_mode(c.followee_id,p_follower) end
 from claimed c join public.profiles me on me.id=p_follower and me.handle is not null
$$;
revoke all on function public.claim_follow_notices(uuid) from public,anon,authenticated;
grant execute on function public.claim_follow_notices(uuid) to service_role;
-- After a tap on such a notification: the asker's handle if they withdrew the request, otherwise null. A withdrawal leaves nothing behind; a no from either
-- side leaves its trace, and then this stays silent. Only someone who was told about the request gets an answer.
create function public.withdrawn_follow_request(p_handle text) returns text
language sql stable security definer set search_path=public,pg_temp as $$
 select p.handle from public.profiles p join public.follow_request_notices n on n.follower_id=p.id and n.followee_id=public.joined_uid()
 where p.id=public.resolve_social_handle(p_handle)
  and not exists(select 1 from public.follows f where f.follower_id=p.id and f.followee_id=n.followee_id)
  and not exists(select 1 from public.share_follow_opt_outs o where o.follower_id=p.id and o.followee_id=n.followee_id)
$$;
revoke all on function public.withdrawn_follow_request(text) from public,anon,service_role;
grant execute on function public.withdrawn_follow_request(text) to authenticated;
notify pgrst,'reload schema';
commit;
