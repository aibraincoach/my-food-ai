#!/bin/sh
set -eu
umask 077
work=$(mktemp -d)
tar -xf - -C "$work" database.dump counts.json
export PGHOST="$work" PGUSER=postgres PGDATABASE=postgres
initdb -D "$work/pg" -U postgres -A trust --no-locale --encoding=UTF8 >/dev/null
pg_ctl -D "$work/pg" -l "$work/postgres.log" -o "-h '' -k $work -c shared_buffers=16MB -c shared_preload_libraries=pg_cron,pg_net,pg_stat_statements -c cron.launch_active_jobs=off -c pg_net.database_name=backup_restore_disabled" start >/dev/null
trap 'pg_ctl -D "$work/pg" -m immediate stop >/dev/null 2>&1 || true' EXIT
psql -Xq -v ON_ERROR_STOP=1 <<'SQL'
create role anon;
create role authenticated;
create role authenticator;
create role cli_login_postgres;
create role dashboard_user;
create role pgbouncer;
create role service_role bypassrls;
create role supabase_admin superuser;
create role supabase_auth_admin;
create role supabase_etl_admin;
create role supabase_functions_admin;
create role supabase_privileged_role;
create role supabase_read_only_user;
create role supabase_realtime_admin;
create role supabase_replication_admin;
create role supabase_storage_admin;
SQL
pg_restore --exit-on-error --single-transaction --dbname=postgres "$work/database.dump"
psql -XqAt -v ON_ERROR_STOP=1 <<'SQL'
select json_build_object('posts',(select count(*) from public.posts),
 'post_media',(select count(*) from public.post_media),
 'post_items',(select count(*) from public.post_items),
 'profiles',(select count(*) from public.profiles),
 'auth.users',(select count(*) from auth.users),
 'jobs',(select count(*) from public.jobs));
SQL
cat "$work/counts.json"
