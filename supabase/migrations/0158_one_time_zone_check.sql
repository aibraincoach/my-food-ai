-- #1769: one cheap time-zone check for every caller.
-- pg_timezone_names reads and parses every tzdata file on each call (about
-- 50-60 ms idle, seconds under load). The same names are captured once here,
-- from this database's own tzdata, and checked by primary key. The accepted
-- set is exactly pg_timezone_names at migration time, so abbreviations ('JST')
-- and POSIX strings ('UTC+5'), which `at time zone` alone would accept, stay
-- rejected. After a Postgres upgrade that changes tzdata, re-sync in one
-- transaction: delete from public.time_zone_names where name not in (select name
-- from pg_timezone_names); insert into public.time_zone_names select name from
-- pg_timezone_names on conflict do nothing; (PR #1779 has the read-back check.)
begin;
set local lock_timeout='1s';
-- Reading pg_timezone_names once can take seconds on a loaded host.
set local statement_timeout='15s';

create table public.time_zone_names(name text primary key);
alter table public.time_zone_names enable row level security;
revoke all on table public.time_zone_names from public,anon,authenticated;
insert into public.time_zone_names(name) select name from pg_timezone_names;

create function public.is_time_zone(p_zone text) returns boolean
language sql stable security definer set search_path=public,pg_temp as $$
 select exists(select 1 from public.time_zone_names where name=p_zone)
$$;
revoke all on function public.is_time_zone(text) from public,anon;
-- guard_render_time_zone runs as the writing role, so authenticated needs it.
grant execute on function public.is_time_zone(text) to authenticated,service_role;

-- Replace the check inside each live definition, changing nothing else, so no
-- copied body can undo a later change to these functions.
do $$
declare
 fn regprocedure;
 before text;
 after text;
begin
 foreach fn in array array[
  'public.guard_render_time_zone()'::regprocedure,
  'public.reserve_post_upload_with_options(uuid,uuid,text,timestamptz,jsonb,jsonb,integer,boolean,text)'::regprocedure,
  'public.require_capture_zone(text)'::regprocedure,
  'public.admin_people(text,timestamptz,uuid[],integer,uuid)'::regprocedure,
  'public.admin_console_people(uuid,text,text,integer,text,timestamptz,uuid)'::regprocedure
 ] loop
  before:=pg_get_functiondef(fn);
  after:=regexp_replace(before,'exists\(select 1 from pg_timezone_names where name=([a-z_.]+)\)','public.is_time_zone(\1)','g');
  after:=replace(after,'pg_timezone_names is authoritative','public.time_zone_names (this database''s tzdata) is authoritative');
  if after=before or after ~ 'pg_timezone_names' then
   raise exception 'Time-zone check not replaced in %',fn;
  end if;
  execute after;
 end loop;
end $$;

notify pgrst, 'reload schema';
commit;
