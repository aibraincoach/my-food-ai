-- #1807: owner-only read-only MCP connection. A new agent token kind `owner`,
-- always read-only, never valid on a person's /mcp address, and a person's
-- token never valid on the owner address. The address carries the key
-- (mfa_own_...), like Profile > Agents links.
begin;
set local lock_timeout='1s';
set local statement_timeout='5s';
alter table public.agent_tokens drop constraint if exists agent_tokens_access_kind_check;
alter table public.agent_tokens add constraint agent_tokens_access_kind_check check(access_kind in('token','link','owner'));
alter table public.agent_tokens drop constraint if exists agent_token_expiry_kind;
alter table public.agent_tokens add constraint agent_token_expiry_kind check(
 (access_kind='token' and expires_at is null) or
 (access_kind='link' and mode='read_only' and expires_at=created_at+interval '720 hours' and expires_at is not null) or
 (access_kind='owner' and mode='read_only' and expires_at is null));
create or replace function public.set_agent_link_expiry()returns trigger
language plpgsql set search_path=public,pg_temp as $expiry$
begin
 new.expires_at:=case when new.access_kind='link' then new.created_at+interval '720 hours' else null end;
 return new;
end $expiry$;
commit;
