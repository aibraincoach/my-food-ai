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
-- No UPDATE grant, including for the service: changed bytes need a new path.
-- Deployed only after the app no longer requests overwrites.
drop policy media_owner_update on storage.objects;
drop policy media_avatar_update on storage.objects;
comment on table public.media_r2_copy is 'Verified R2 bytes for an immutable media path. Service only. Read access checks precede store selection; absence selects Supabase, errors never fall back.';
commit;
