-- Every family shares one service-managed, write-once certificate.
-- A certificate is inserted only after the service verifies the R2 bytes.
-- Do not insert a certificate before the source generation/path is frozen.
begin;
set local lock_timeout='1s';
set local statement_timeout='5s';
create table public.media_r2_copy (
 path text primary key,
 sha256 text not null check (sha256 ~ '^[0-9a-f]{64}$'),
 bytes bigint not null check (bytes >= 0),
 verified_at timestamptz not null default clock_timestamp(),
 constraint media_r2_copy_path check (
  length(path) between 3 and 1024
  and path not like '/%' and path not like '%/'
  and position('/' in path)>0 and position('//' in path)=0
  and position(chr(92) in path)=0 and position('%' in path)=0
  and path !~ '[[:cntrl:]]' and path !~ '(^|/)[.]{1,2}(/|$)'
 )
);
alter table public.media_r2_copy enable row level security;
revoke all on public.media_r2_copy from public,anon,authenticated,service_role;
grant select,insert,delete on public.media_r2_copy to service_role;
create policy media_r2_copy_service_read on public.media_r2_copy
 for select to service_role using (true);
create policy media_r2_copy_service_insert on public.media_r2_copy
 for insert to service_role with check (true);
create policy media_r2_copy_service_delete on public.media_r2_copy
 for delete to service_role using (true);
-- No UPDATE grant: an issued certificate cannot be edited in place.
-- Trusted service deletion revokes a retired certificate. Any later issuance
-- requires fresh byte verification; object writers must use a new path for changed bytes.
-- Existing storage update policies retire in the chain's final migration,
-- after the new writer path is verified in production. This catalog is additive.
comment on table public.media_r2_copy is 'Verified R2 bytes for an immutable media path. Service only. Read access checks precede store selection; absence selects Supabase, errors never fall back.';
-- POST body lookup avoids placing object paths in a long query URL.
create function public.read_media_r2_copies(p_paths text[]) returns setof public.media_r2_copy
language plpgsql stable security invoker set search_path=public,pg_temp as $$
begin
 if p_paths is null or cardinality(p_paths)>1000 or array_position(p_paths,null) is not null then
  raise exception 'Invalid media copy lookup' using errcode='22023';
 end if;
 return query select c.* from public.media_r2_copy c where c.path=any(p_paths);
end $$;
revoke all on function public.read_media_r2_copies(text[]) from public,anon,authenticated,service_role;
grant execute on function public.read_media_r2_copies(text[]) to service_role;
commit;
