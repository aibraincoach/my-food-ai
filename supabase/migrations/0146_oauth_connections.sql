-- Round 51 (#1450): ChatGPT connects through our own OAuth 2.1 layer over agent
-- tokens. One approved connection is one agent_tokens row (access_kind 'oauth',
-- mode 'read_add'), so it is listed and revoked on the Agents page; revoking it
-- ends the access token and the refresh token at once. Only hashes are stored.
-- Number to be confirmed at merge (0143-0145 are taken by open PRs).
begin;
set local lock_timeout='1s';set local statement_timeout='5s';

-- read_add: list, get and log; never correct (the PM's smallest permission set).
alter table public.agent_tokens drop constraint if exists agent_tokens_mode_check;
alter table public.agent_tokens add constraint agent_tokens_mode_check check(mode in('read_only','read_write','read_add'));
alter table public.agent_tokens drop constraint if exists agent_tokens_access_kind_check;
alter table public.agent_tokens add constraint agent_tokens_access_kind_check check(access_kind in('token','link','oauth'));
alter table public.agent_tokens drop constraint if exists agent_token_expiry_kind;
alter table public.agent_tokens add constraint agent_token_expiry_kind check(
 (access_kind='token' and mode in('read_only','read_write') and expires_at is null) or
 (access_kind='link' and mode='read_only' and expires_at=created_at+interval '720 hours' and expires_at is not null) or
 (access_kind='oauth' and mode='read_add' and expires_at is not null));

-- OAuth access tokens carry their own one-hour expiry; links keep 720 hours.
create or replace function public.set_agent_link_expiry()returns trigger
language plpgsql set search_path=public,pg_temp as $expiry$
begin
 new.expires_at:=case when new.access_kind='link' then new.created_at+interval '720 hours'
  when new.access_kind='oauth' then new.expires_at else null end;
 return new;
end $expiry$;

create or replace function public.agent_log_meal(p_user_id uuid,p_token_id uuid,p_caption text,p_eaten_at timestamptz,p_render_zone text) returns uuid
language plpgsql security definer set search_path=public,pg_temp as $$
declare v_post uuid:=gen_random_uuid();
begin
 perform public.require_capture_zone(p_render_zone);
 -- An expired OAuth access token is refused here too, not only in the app.
 perform 1 from public.agent_tokens where id=p_token_id and user_id=p_user_id and revoked_at is null
  and(expires_at is null or expires_at>clock_timestamp()) for share;
 if not found then raise exception 'Token required' using errcode='42501';end if;
 if (select mode from public.agent_tokens where id=p_token_id) not in('read_write','read_add') then raise exception 'Read-only key' using errcode='PT403';end if;
 if p_caption is null or length(btrim(p_caption))=0 or length(p_caption)>2000 or p_eaten_at is null or p_eaten_at>now() then
  raise exception 'Invalid meal' using errcode='22023';end if;
 perform public.reserve_post_upload_with_leftovers(v_post,p_user_id,p_caption,p_eaten_at,'[]'::jsonb,null,'{}'::integer[],false,p_render_zone);
 perform public.publish_uploaded_post(v_post,p_user_id);
 update public.posts set agent_token_id=p_token_id where id=v_post and user_id=p_user_id;
 insert into public.agent_activity(token_id,user_id,action,post_id) values(p_token_id,p_user_id,'posted',v_post);
 return v_post;
end $$;

create table public.oauth_codes(
 code_hash text primary key check(code_hash ~ '^[a-f0-9]{64}$'),
 user_id uuid not null references auth.users(id) on delete cascade,
 client_id text not null check(length(client_id) between 1 and 512),
 client_name text not null check(length(client_name) between 1 and 40),
 redirect_uri text not null check(length(redirect_uri) between 1 and 512),
 code_challenge text not null check(code_challenge ~ '^[A-Za-z0-9_-]{43}$'),
 scope text not null check(scope='meals:read_add'),
 resource text not null check(length(resource) between 1 and 512),
 created_at timestamptz not null default now(),
 expires_at timestamptz not null default now()+interval '10 minutes',
 used_at timestamptz,
 agent_token_id uuid references public.agent_tokens(id) on delete set null);
create table public.oauth_refresh(
 agent_token_id uuid primary key references public.agent_tokens(id) on delete cascade,
 client_id text not null,
 resource text not null,
 refresh_hash text not null unique check(refresh_hash ~ '^[a-f0-9]{64}$'),
 expires_at timestamptz not null,
 -- The token this one replaced, and when: a retry with it is honoured for the
 -- grace window the caller passes (a lost rotation response), then revokes.
 previous_hash text check(previous_hash ~ '^[a-f0-9]{64}$'),
 rotated_at timestamptz,
 -- A pair issued to a retry of previous_hash inside the grace window. It is
 -- valid beside refresh_hash, because the client keeps only one of the two
 -- responses and we can't know which; the first one used retires the other.
 sibling_hash text unique check(sibling_hash ~ '^[a-f0-9]{64}$'));
-- Every refresh token rotated away and not yet expired, so reuse of any of
-- them is a replay (OAuth 2.1 / RFC 9700: revoke on reuse, not only of the
-- last one). A spent token past its own expiry could not be used anyway, so
-- its row is pruned: the table holds at most one connection-lifetime of rows.
create table public.oauth_refresh_spent(
 refresh_hash text primary key check(refresh_hash ~ '^[a-f0-9]{64}$'),
 agent_token_id uuid not null references public.agent_tokens(id) on delete cascade,
 expires_at timestamptz not null);
-- Rotation prunes by connection, code issue prunes by expiry, and cascades
-- follow the foreign keys: none of them scans a whole table.
create index oauth_refresh_spent_token_idx on public.oauth_refresh_spent(agent_token_id);
create index oauth_refresh_spent_expires_idx on public.oauth_refresh_spent(expires_at);
create index oauth_codes_user_idx on public.oauth_codes(user_id);
create index oauth_codes_token_idx on public.oauth_codes(agent_token_id) where agent_token_id is not null;
create index oauth_codes_expires_idx on public.oauth_codes(expires_at);
alter table public.oauth_refresh_spent enable row level security;
alter table public.oauth_codes enable row level security;
alter table public.oauth_refresh enable row level security;
revoke all on public.oauth_codes,public.oauth_refresh,public.oauth_refresh_spent from public,anon,authenticated;

create function public.oauth_issue_code(p_user uuid,p_code_hash text,p_client_id text,p_client_name text,p_redirect text,p_challenge text,p_scope text,p_resource text)
returns void language plpgsql security definer set search_path=public,pg_temp as $$
begin
 delete from public.oauth_codes where expires_at<now()-interval '1 day';
 delete from public.oauth_refresh_spent where expires_at<=now();
 insert into public.oauth_codes(code_hash,user_id,client_id,client_name,redirect_uri,code_challenge,scope,resource)
 values(p_code_hash,p_user,p_client_id,left(btrim(p_client_name),40),p_redirect,p_challenge,p_scope,p_resource);
end $$;

-- Refusals return null instead of raising: a raise would roll back the writes
-- that must survive it (the burnt code, the revoked connection).
-- Single use: any exchange attempt burns the code; a second exchange of a code
-- revokes what the first one issued (RFC 6749 4.1.2). PKCE: the caller passes S256(verifier).
create function public.oauth_exchange_code(p_code_hash text,p_client_id text,p_redirect text,p_challenge text,p_resource text,
 p_access_hash text,p_access_last4 text,p_refresh_hash text)
returns uuid language plpgsql security definer set search_path=public,pg_temp as $$
declare c public.oauth_codes;v_token uuid;
begin
 select * into c from public.oauth_codes where code_hash=p_code_hash for update;
 if not found then return null;end if;
 if c.used_at is not null then
  update public.agent_tokens set revoked_at=now() where id=c.agent_token_id and revoked_at is null;
  return null;end if;
 update public.oauth_codes set used_at=now() where code_hash=p_code_hash;
 if c.expires_at<=now() or c.client_id<>p_client_id or c.redirect_uri<>p_redirect or c.code_challenge<>p_challenge or c.resource<>p_resource then
  return null;end if;
 -- One connection per person and client: approving again replaces the old one.
 -- Two exchanges for the same person and client wait here in turn, so the
 -- second one's revoke sees (and replaces) the first one's new connection.
 perform pg_advisory_xact_lock(hashtextextended('oauth-connection:'||c.user_id||':'||c.client_id,0));
 update public.agent_tokens t set revoked_at=now() from public.oauth_refresh r
  where r.agent_token_id=t.id and t.user_id=c.user_id and r.client_id=c.client_id and t.revoked_at is null;
 insert into public.agent_tokens(user_id,name,mode,access_kind,token_hash,token_last4,expires_at)
 values(c.user_id,c.client_name,'read_add','oauth',p_access_hash,p_access_last4,now()+interval '1 hour') returning id into v_token;
 insert into public.oauth_refresh(agent_token_id,client_id,resource,refresh_hash,expires_at)
 values(v_token,c.client_id,c.resource,p_refresh_hash,now()+interval '30 days');
 update public.oauth_codes set agent_token_id=v_token where code_hash=p_code_hash;
 return v_token;
end $$;

-- Rotation: each refresh replaces both tokens. Presenting the previous refresh
-- token again is a replay, so it revokes the connection.
create function public.oauth_rotate_refresh(p_refresh_hash text,p_client_id text,p_resource text,p_access_hash text,p_access_last4 text,p_new_refresh_hash text,p_grace_seconds integer)
returns uuid language plpgsql security definer set search_path=public,pg_temp as $$
declare r public.oauth_refresh;retry boolean:=false;
begin
 select f.* into r from public.oauth_refresh f join public.agent_tokens t on t.id=f.agent_token_id
  where (f.refresh_hash=p_refresh_hash or f.sibling_hash=p_refresh_hash) and t.revoked_at is null for update of f,t;
 -- Replay is checked after the lock, in a new statement: a request that waited
 -- on a concurrent rotation of the same token sees its committed spent row here
 -- and revokes, instead of only being refused.
 if not found then
  -- The token just replaced, presented again within the grace window (a retry
  -- after a lost response, or a parallel retry): rotate again, don't revoke.
  select f.* into r from public.oauth_refresh f join public.agent_tokens t on t.id=f.agent_token_id
   where f.previous_hash=p_refresh_hash and f.rotated_at>now()-make_interval(secs=>greatest(p_grace_seconds,0))
    and t.revoked_at is null for update of f,t;
  retry:=found;
 end if;
 if not found then
  update public.agent_tokens set revoked_at=now() where id=(select agent_token_id from public.oauth_refresh_spent where refresh_hash=p_refresh_hash) and revoked_at is null;
  return null;end if;
 if r.expires_at<=now() or r.client_id<>p_client_id or (p_resource is not null and r.resource<>p_resource) then
  return null;end if;
 update public.agent_tokens set token_hash=p_access_hash,token_last4=p_access_last4,expires_at=now()+interval '1 hour' where id=r.agent_token_id;
 if retry then
  -- The new pair is a sibling of the current one, so whichever response the
  -- client kept still refreshes. The window is not extended, and a further
  -- retry replaces this sibling; the replaced one is then refused, not
  -- treated as a replay, so it never revokes the connection.
  update public.oauth_refresh set sibling_hash=p_new_refresh_hash where agent_token_id=r.agent_token_id;
  return r.agent_token_id;
 end if;
 -- The presented token and its unused sibling are spent: either one again is a replay.
 insert into public.oauth_refresh_spent(refresh_hash,agent_token_id,expires_at)
  select h,r.agent_token_id,r.expires_at from unnest(array[r.refresh_hash,r.sibling_hash]) h where h is not null on conflict(refresh_hash) do nothing;
 delete from public.oauth_refresh_spent where agent_token_id=r.agent_token_id and expires_at<=now();
 update public.oauth_refresh set refresh_hash=p_new_refresh_hash,sibling_hash=null,expires_at=now()+interval '30 days',previous_hash=p_refresh_hash,rotated_at=now() where agent_token_id=r.agent_token_id;
 return r.agent_token_id;
end $$;

-- RFC 7009: either token of a connection revokes the whole connection.
create function public.oauth_revoke(p_hash text,p_client_id text)returns void
language plpgsql security definer set search_path=public,pg_temp as $$
begin
 update public.agent_tokens t set revoked_at=now() from public.oauth_refresh r
  where r.agent_token_id=t.id and r.client_id=p_client_id and t.revoked_at is null
   and (t.token_hash=p_hash or r.refresh_hash=p_hash or r.sibling_hash=p_hash);
end $$;

revoke all on function public.oauth_issue_code(uuid,text,text,text,text,text,text,text),
 public.oauth_exchange_code(text,text,text,text,text,text,text,text),
 public.oauth_rotate_refresh(text,text,text,text,text,text,integer),public.oauth_revoke(text,text) from public,anon,authenticated;
grant execute on function public.oauth_issue_code(uuid,text,text,text,text,text,text,text),
 public.oauth_exchange_code(text,text,text,text,text,text,text,text),
 public.oauth_rotate_refresh(text,text,text,text,text,text,integer),public.oauth_revoke(text,text) to service_role;

notify pgrst,'reload schema';
commit;
