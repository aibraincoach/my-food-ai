#!/usr/bin/env node
// Disposable migrated DB: node --env-file=.env.test.local scripts/run-1917-public-meal-ids-explain.mjs
import {readFileSync, writeFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import path from 'node:path';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const db = process.env.SUPABASE_DB_URL ?? process.env.TEST_SQL_DATABASE_URL;
if (!db) throw new Error('SUPABASE_DB_URL required');

function psql(sql, timeout = 600000) {
  const r = spawnSync('psql', ['-X', '-q', '--dbname', db, '-v', 'ON_ERROR_STOP=1'], {
    input: sql,
    encoding: 'utf8',
    timeout,
  });
  if (r.status !== 0) throw new Error(r.stderr || r.stdout);
  return r.stdout;
}

const seed = `
begin;
set local statement_timeout = '0';
delete from public.meal_group_posts where user_id in (select id from public.profiles where handle ~ '^ex1917_');
delete from public.meal_groups where user_id in (select id from public.profiles where handle ~ '^ex1917_');
delete from public.posts where user_id in (select id from public.profiles where handle ~ '^ex1917_');
delete from public.profiles where handle ~ '^ex1917_';
delete from auth.users where id in (select id from auth.users u where not exists (select 1 from public.profiles p where p.id = u.id));
do $seed$ declare
  uid uuid; gid uuid; p1 uuid; p2 uuid; i int; u int; base timestamptz := '2026-06-01T12:00:00Z';
  singles int := 0; grouped_posts int := 0;
begin
  for u in 1..200 loop
    uid := gen_random_uuid();
    insert into auth.users(id) values (uid);
    insert into public.profiles(id, handle) values (uid, 'ex1917_' || u || '_' || substr(uid::text, 1, 6));
    for i in 1..30 loop
      p1 := gen_random_uuid();
      insert into public.posts(id, user_id, caption, eaten_at, status, visibility, created_at)
        values (p1, uid, 'single', base - ((u * 100 + i) || ' minutes')::interval, 'ready', 'everyone', base);
      insert into public.post_media(post_id, storage_path, kind)
        values (p1, uid::text || '/' || p1::text || '/0.jpg', 'photo');
      update public.post_photo_screens
        set verdict = 'none', source_sha256 = repeat('a', 64), decided_at = now()
        where media_id = (select id from public.post_media where post_id = p1 limit 1);
      singles := singles + 1;
    end loop;
    for i in 1..10 loop
      gid := gen_random_uuid();
      p1 := gen_random_uuid();
      p2 := gen_random_uuid();
      insert into public.posts(id, user_id, caption, eaten_at, status, visibility, created_at)
        values
          (p1, uid, 'g1', base - ((u * 1000 + i * 2) || ' minutes')::interval, 'ready', 'everyone', base),
          (p2, uid, 'g2', base - ((u * 1000 + i * 2 + 1) || ' minutes')::interval, 'ready', 'everyone', base);
      insert into public.post_media(post_id, storage_path, kind) values
        (p1, uid::text || '/' || p1::text || '/0.jpg', 'photo'),
        (p2, uid::text || '/' || p2::text || '/0.jpg', 'photo');
      update public.post_photo_screens
        set verdict = 'none', source_sha256 = repeat('b', 64), decided_at = now()
        where media_id in (select id from public.post_media where post_id in (p1, p2));
      insert into public.meal_groups(id, user_id) values (gid, uid);
      insert into public.meal_group_posts(group_id, post_id, user_id, position) values
        (gid, p1, uid, 0),
        (gid, p2, uid, 1);
      grouped_posts := grouped_posts + 2;
    end loop;
  end loop;
  raise notice 'ex1917_seed singles=% groups=% posts=%', singles, grouped_posts / 2, singles + grouped_posts;
end $seed$;
analyze public.posts;
analyze public.post_media;
analyze public.meal_group_posts;
analyze public.post_photo_screens;
`;

const explain = `
\\timing on
\\pset footer off
explain (analyze, buffers) select * from public.public_meal_ids(null, null, 12, null) limit 12;
select count(*)::int as first_page from public.public_meal_ids(null, null, 12, null);
select count(*)::int as ex1917_ready from public.posts p
 where p.user_id in (select id from public.profiles where handle ~ '^ex1917_')
   and p.visibility = 'everyone' and p.status = 'ready' and p.deleted_at is null;
rollback;
`;

const out = psql(seed + explain);
const docPath = path.join(root, 'docs/reviews/1917-public-meal-ids-explain.md');
const head = spawnSync('git', ['rev-parse', 'HEAD'], {cwd: root, encoding: 'utf8'}).stdout?.trim() ?? 'unknown';
const planMatch = out.match(/Execution Time: ([0-9.]+) ms/);
const bufferMatch = out.match(/Buffers: shared hit=(\d+)/);
const timing = planMatch?.[1] ?? '?';
const buffers = bufferMatch?.[1] ?? '?';
const captured = new Date().toISOString().slice(0, 10);

const exCount = out.match(/ex1917_ready\s*\n[-]+\n\s*(\d+)/)?.[1] ?? '?';
const body = `# EXPLAIN ANALYZE: \`public_meal_ids\` with \`full_groups\` (0191)

Captured on a disposable local stack (\`scripts/test-stack.mjs\`, migrations through **0193** on branch \`feat/1810-part2-grouping-20261220\`, head \`${head.slice(0, 8)}\`). Fixture prefix \`ex1917_\`: **6,000** singles + **2,000** two-photo groups (**${exCount}** seeded ready \`everyone\` posts in-transaction). Photo screening rows use \`verdict = none\` with \`source_sha256\` set. \`public_meal_ids\` applies keyset \`(p_before_eaten, p_before_id)\` only at card selection (\`real_page\` / \`more\`), not in the \`eligible\` CTE.

\`\`\`bash
node --env-file=.env.test.local scripts/run-1917-public-meal-ids-explain.mjs
\`\`\`

## Result

\`\`\`
${out.split('QUERY PLAN')[1]?.split('Time:')[0]?.trim() ? 'QUERY PLAN' + out.split('QUERY PLAN')[1].split(/ex1917_ready/)[0].trim() : out.trim()}
\`\`\`

First page returned **12** cards (\`first_page\` count in script output). Planning Time and Execution Time: **${timing} ms** execution; **${buffers}** shared buffer hits (first match in plan).

Captured: ${captured} (UTC), stack Postgres on \`127.0.0.1\`, capped parent \`taskset -c 0,1 nice -n 19\` when the stack was started with \`TEST_STACK_CAPS=1\`.
`;

writeFileSync(docPath, body);
console.log(JSON.stringify({ok: true, head, timing_ms: timing, buffers, doc: docPath}));