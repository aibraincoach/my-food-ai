#!/usr/bin/env bash
set -euo pipefail
umask 077
root=$(mktemp -d)
cleanup() {
  pg_ctl -D "$root/pg" -m immediate stop >/dev/null 2>&1 || true
  node -e 'require("node:fs").rmSync(process.argv[1],{recursive:true,force:true})' "$root"
}
trap cleanup EXIT
export PGPORT=$(python3 -c 'import socket; s=socket.socket(); s.bind(("127.0.0.1",0)); print(s.getsockname()[1])')
export PGHOST=127.0.0.1 PGUSER=postgres PGDATABASE=postgres
initdb -D "$root/pg" -U postgres -A trust --no-locale >/dev/null
pg_ctl -D "$root/pg" -l "$root/postgres.log" -o "-h 127.0.0.1 -p $PGPORT -k $root" start >/dev/null
psql -Xq -v ON_ERROR_STOP=1 <<'SQL'
create schema auth;
create schema storage;
create schema cron;
create table auth.users(id integer primary key);
create table storage.objects(id integer primary key);
create table cron.job(id integer primary key);
create table public.posts(id integer primary key);
create table public.post_media(id integer primary key);
create table public.post_items(id integer primary key);
create table public.profiles(id integer primary key);
create table public.jobs(id integer primary key);
insert into public.posts values(1);
insert into auth.users values(1);
insert into cron.job values(1);
SQL
export SUPABASE_DB_URL="postgres://postgres@127.0.0.1:$PGPORT/postgres?sslmode=disable"
age-keygen -o "$root/identity" 2>/dev/null
export DB_BACKUP_AGE_RECIPIENT=$(age-keygen -y "$root/identity")
mkdir "$root/bin"
cat > "$root/bin/pg_dump" <<'SHIM'
#!/usr/bin/env bash
if [[ $1 == --snapshot=* ]]; then
  PGOPTIONS= psql -Xq -v ON_ERROR_STOP=1 -c 'insert into public.posts values(2)'
fi
PATH=${PATH#*:} exec pg_dump "$@"
SHIM
chmod 700 "$root/bin/pg_dump"
PATH="$root/bin:$PATH" node scripts/db-backup.mjs capture "$root/archive.age"
createdb restored
age -d -i "$root/identity" "$root/archive.age" | (
  IFS= read -r manifest
  jq -e '.format==1 and .counts.posts==1 and .counts."auth.users"==1 and .counts.post_media==0 and .counts.jobs==0' <<< "$manifest" >/dev/null
  pg_restore --exit-on-error --dbname=restored
)
test "$(psql -XAtc 'select count(*) from public.posts')" = 2
test "$(psql -XAtd restored -c 'select count(*) from public.posts')" = 1
test "$(psql -XAtd restored -c 'select count(*) from cron.job')" = 1
test "$(psql -XAtd restored -c 'select count(*) from auth.users')" = 1
echo 'Encrypted snapshot dump restores successfully, including concurrent insert isolation.'
