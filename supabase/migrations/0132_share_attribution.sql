-- #1558: opaque attribution metadata, never a content access grant.
-- Provisional number; reconcile actual main order at merge.
begin;
set local lock_timeout='1s';set local statement_timeout='5s';
create table public.share_tokens(
 hash text primary key check(hash~'^[a-f0-9]{64}$'),
 sharer_id uuid not null references auth.users(id)on delete cascade,
 target_kind text not null check(target_kind in('meal','profile')),
 target_id uuid not null,
 target_private boolean not null default false,
 link_sha256 text,
 created_at timestamptz not null default now(),
 check((not target_private and link_sha256 is null)or(target_private and target_kind='meal'and link_sha256~'^[a-f0-9]{64}$'and link_sha256 is not null))
);
create index share_tokens_expired on public.share_tokens(created_at,hash);
create table public.share_token_issuance(
 sharer_id uuid primary key references auth.users(id)on delete cascade,
 hour timestamptz not null,hits integer not null check(hits between 1 and 60)
);
create index share_token_issuance_expired on public.share_token_issuance(hour,sharer_id);
-- A durable first-attribution receipt survives expired-token cleanup. Otherwise
-- cleanup would silently permit a later share to replace a person's first one.
create table public.share_attributions(
 new_user_id uuid primary key references auth.users(id)on delete cascade,
 sharer_id uuid not null references auth.users(id)on delete cascade,
 token_hash text not null check(token_hash~'^[a-f0-9]{64}$'),
 target_kind text not null check(target_kind in('meal','profile')),
 target_id uuid not null,target_private boolean not null,link_sha256 text,
 created_at timestamptz not null default now(),check(new_user_id<>sharer_id)
);
alter table public.share_tokens enable row level security;
alter table public.share_token_issuance enable row level security;
alter table public.share_attributions enable row level security;
revoke all on public.share_tokens,public.share_token_issuance,public.share_attributions from public,anon,authenticated;
grant select,insert,update,delete on public.share_tokens,public.share_token_issuance,public.share_attributions to service_role;

create function public.issue_share_attribution_token(p_sharer uuid,p_hash text,p_kind text,p_target uuid,p_private boolean default false)returns text
language plpgsql security definer set search_path=public,pg_temp set lock_timeout='1s' as $$
declare link_hash text;bucket timestamptz:=date_trunc('hour',clock_timestamp());used integer;
begin
 if p_hash is null or p_hash!~'^[a-f0-9]{64}$'or p_kind not in('meal','profile')or p_kind is null or p_private is null or p_target is null then raise exception 'Invalid attribution input'using errcode='22023';end if;
 if not exists(select 1 from auth.users u join public.profiles p on p.id=u.id where u.id=p_sharer and not u.is_anonymous and p.handle is not null)then return 'missing';end if;
 if p_kind='meal' then
  if p_private then
   select l.secret_sha256 into link_hash from public.posts p join public.meal_share_links l on l.post_id=p.id
    where p.id=p_target and p.user_id=p_sharer and p.deleted_at is null and p.status='ready'and l.enabled;
   if not found then return 'missing';end if;
  elsif not exists(select 1 from public.posts where id=p_target and visibility='everyone'and status='ready'and deleted_at is null)then return 'missing';end if;
 elsif p_private or not exists(select 1 from public.profiles p join auth.users u on u.id=p.id where p.id=p_target and p.handle is not null and not u.is_anonymous)then return 'missing';end if;
 perform pg_advisory_xact_lock(hashtextextended('share-attribution:'||p_sharer::text,0));
 select case when hour=bucket then hits else 0 end into used from public.share_token_issuance where sharer_id=p_sharer;
 if coalesce(used,0)>=60 then return 'limited';end if;
 insert into public.share_token_issuance(sharer_id,hour,hits)values(p_sharer,bucket,1)
 on conflict(sharer_id)do update set hour=bucket,hits=case when public.share_token_issuance.hour=bucket then public.share_token_issuance.hits+1 else 1 end;
 insert into public.share_tokens(hash,sharer_id,target_kind,target_id,target_private,link_sha256)values(p_hash,p_sharer,p_kind,p_target,p_private,link_hash);
 return 'issued';
end$$;

create function public.capture_share_attribution(p_viewer uuid,p_hash text,p_private_hash text default null)returns text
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
 return case when inserted=1 then 'captured'else 'already'end;
end$$;

create function public.read_attributed_sharer(p_viewer uuid)returns jsonb
language plpgsql stable security definer set search_path=public,pg_temp set lock_timeout='1s' as $$
declare a public.share_attributions;result jsonb;
begin
 if not exists(select 1 from auth.users u join public.profiles p on p.id=u.id where u.id=p_viewer and not u.is_anonymous and p.handle is not null)then return null;end if;
 select * into a from public.share_attributions where new_user_id=p_viewer;
 if not found or a.sharer_id=p_viewer or exists(select 1 from public.follows where follower_id=p_viewer and followee_id=a.sharer_id)then return null;end if;
 if a.target_private then
  -- Show-my-name OFF is stronger than incidental public activity elsewhere.
  if not exists(select 1 from public.meal_share_links l join public.posts p on p.id=l.post_id where p.id=a.target_id and p.user_id=a.sharer_id and p.deleted_at is null and p.status='ready'and l.enabled and l.show_name and l.secret_sha256=a.link_sha256)then return null;end if;
 else
  if not exists(select 1 from public.posts where user_id=a.sharer_id and visibility='everyone'and status='ready'and deleted_at is null)then return null;end if;
  if a.target_kind='meal'and not exists(select 1 from public.posts where id=a.target_id and visibility='everyone'and status='ready'and deleted_at is null)then return null;end if;
  if a.target_kind='profile'and not exists(select 1 from public.profiles p join auth.users u on u.id=p.id where p.id=a.target_id and p.handle is not null and not u.is_anonymous)then return null;end if;
 end if;
 select jsonb_build_object('id',p.id,'handle',p.handle,'avatar_url',case when p.avatar_media_id is null then null else '/a/'||p.avatar_media_id::text||'_'||p.avatar_secret||'.webp'end,'shared_link',true)into result
 from public.profiles p join auth.users u on u.id=p.id where p.id=a.sharer_id and p.handle is not null and not u.is_anonymous;
 return result;
end$$;

create function public.retention_share_attribution_tokens_batch(p_limit integer default 1000)returns jsonb
language plpgsql security definer set search_path=public,pg_temp set lock_timeout='1s' as $$
declare a integer;b integer;token_limit integer;
begin
 if p_limit is null or p_limit<1 or p_limit>1000 then raise exception 'Invalid retention batch'using errcode='22023';end if;
 token_limit:=(p_limit*9+9)/10;
 with expired as(select hash from public.share_tokens where created_at<statement_timestamp()-interval '720 hours'order by created_at,hash limit token_limit for update skip locked)
 delete from public.share_tokens t using expired e where t.hash=e.hash;
 get diagnostics a=row_count;
 with expired as(select sharer_id from public.share_token_issuance where hour<statement_timestamp()-interval '1 day'order by hour,sharer_id limit(p_limit-token_limit)for update skip locked)
 delete from public.share_token_issuance t using expired e where t.sharer_id=e.sharer_id;
 get diagnostics b=row_count;
 return jsonb_build_object('tokens',a,'buckets',b,'total',a+b);
end$$;
revoke all on function public.issue_share_attribution_token(uuid,text,text,uuid,boolean),public.capture_share_attribution(uuid,text,text),public.read_attributed_sharer(uuid),public.retention_share_attribution_tokens_batch(integer)from public,anon,authenticated;
grant execute on function public.issue_share_attribution_token(uuid,text,text,uuid,boolean),public.capture_share_attribution(uuid,text,text),public.read_attributed_sharer(uuid),public.retention_share_attribution_tokens_batch(integer)to service_role;
select cron.schedule('my-food-ai-share-attribution-retention','50 3 * * *','begin;set local lock_timeout=''1s'';set local statement_timeout=''5s'';select public.retention_share_attribution_tokens_batch(1000);commit;');
notify pgrst,'reload schema';
commit;
