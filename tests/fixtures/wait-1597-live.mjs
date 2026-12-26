// #1597 D1 live browser proof: synthetic owner account, wait-stats history, and scene meals.
// TEST_ENV_FILE=<loopback> WAIT1597_DIR=<private out> node tests/fixtures/wait-1597-live.mjs setup|cleanup
import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { createClient } from '@supabase/supabase-js';
import { createServerClient } from '@supabase/ssr';

if (process.env.TEST_ENV_FILE) process.loadEnvFile(process.env.TEST_ENV_FILE);
const e = process.env;
if (
  e.MFA_TEST_DISPOSABLE !== '1' ||
  [e.APP_URL, e.NEXT_PUBLIC_SUPABASE_URL, e.TEST_SQL_DATABASE_URL].some((u) => !u || new URL(u).hostname !== '127.0.0.1')
) {
  throw Error('Owned disposable loopback stack required');
}
const dir = path.resolve(e.WAIT1597_DIR ?? '/tmp/wait-1597-live');
const ledger = e.WAIT1597_FIXTURE ?? path.join(dir, 'fixture.json');
const sessionFile = e.TEST_SESSION_FILE ?? path.join(dir, 'session.json');
const tipSessionFile = e.WAIT1597_TIP_SESSION ?? path.join(dir, 'session-tip.json');
if ([ledger, sessionFile, tipSessionFile].some((f) => path.resolve(f).startsWith(process.cwd() + path.sep))) {
  throw Error('Keep fixture output outside the repository');
}
const admin = createClient(e.NEXT_PUBLIC_SUPABASE_URL, e.SUPABASE_SECRET_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const sql = (q) =>
  execFileSync('psql', ['-XqAt', '--dbname', e.TEST_SQL_DATABASE_URL, '-v', 'ON_ERROR_STOP=1'], {
    input: q,
    encoding: 'utf8',
  }).trim();
const sqlLast = (q) => sql(q).split('\n').filter(Boolean).pop();
const sqlJson = (q) => JSON.parse(sqlLast(q));
const photoBytes = await fs.readFile(new URL('./storage-photo.jpg', import.meta.url));

async function writeSession(email, password, outPath) {
  const cookies = [];
  const client = createServerClient(e.NEXT_PUBLIC_SUPABASE_URL, e.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY, {
    cookies: {
      getAll: () => cookies,
      setAll: (rows) => {
        for (const row of rows) {
          const i = cookies.findIndex((c) => c.name === row.name);
          if (i < 0) cookies.push(row);
          else cookies[i] = row;
        }
      },
    },
  });
  const login = await client.auth.signInWithPassword({ email, password });
  if (login.error) throw login.error;
  await fs.writeFile(outPath, JSON.stringify(cookies), { mode: 0o600 });
}

async function uploadPhoto(userId, postId) {
  const storagePath = `${userId}/${postId}/0.jpg`;
  const upload = await fetch(`${e.NEXT_PUBLIC_SUPABASE_URL}/storage/v1/object/media/${storagePath}`, {
    method: 'POST',
    headers: {
      apikey: e.SUPABASE_SECRET_KEY,
      Authorization: `Bearer ${e.SUPABASE_SECRET_KEY}`,
      'Content-Type': 'image/jpeg',
    },
    body: photoBytes,
  });
  if (!upload.ok) throw Error(`Photo upload failed ${upload.status}`);
  sql(`insert into public.post_media(post_id, storage_path, kind, position, width, height, photo_secret)
    values ('${postId}', '${storagePath}', 'photo', 0, 48, 36, repeat('a', 32))
    on conflict do nothing;`);
}

async function addMeal(userId, { status, agoSec, failReason, photo, eatenOffsetMin, caption }) {
  const cap = (caption ?? 'Wait proof meal').replace(/'/g, "''");
  const fail = failReason ? `'${failReason.replace(/'/g, "''")}'` : 'null';
  let id;
  if (status === 'ready') {
    id = sql(
      `select create_food_post('${userId}', now()-interval '${eatenOffsetMin} minutes', '${cap}', 120, '{"calories":220,"protein_g":6,"carbs_g":28,"fat_g":5,"micronutrients":[],"source_ref":"1"}'::jsonb, null);`,
    );
    sql(`update public.posts set status='ready', visibility='only_me', render_time_zone='UTC', created_at=now()-interval '${agoSec} seconds', analysis_initialized_at=now() where id='${id}';
      insert into public.post_comments(post_id, author, body) values ('${id}', 'model', 'Seeded analysis summary');`);
    if (photo) await uploadPhoto(userId, id);
    return id;
  }
  id = randomUUID();
  sql(`insert into public.posts(id, user_id, status, caption, visibility, created_at, eaten_at, fail_reason, render_time_zone)
    values ('${id}', '${userId}', '${status}', '${cap}', 'only_me', now()-interval '${agoSec} seconds', now()-interval '${eatenOffsetMin} minutes', ${fail}, 'UTC');`);
  if (photo) await uploadPhoto(userId, id);
  return id;
}

function seedWaitStatsHistory(statsUser) {
  sql(`insert into auth.users(id) values ('${statsUser}') on conflict do nothing;
    insert into public.profiles(id, handle, role) values ('${statsUser}', 'stats_${statsUser.slice(0, 8)}', 'user') on conflict do nothing;`);
  for (let i = 0; i < 12; i++) {
    const id = randomUUID();
    const sec = (i + 1) * 10;
    sql(`insert into public.posts(id, user_id, status, created_at, deleted_at) values ('${id}', '${statsUser}', 'ready', now()-interval '2 days', null);
      insert into public.post_media(post_id, storage_path, kind, position) values ('${id}', '${statsUser}/${id}/0.jpg', 'photo', 0);
      insert into public.jobs(post_id, kind, status, finished_at) values ('${id}', 'analyze', 'finished', now()-interval '2 days'+interval '${sec} seconds');`);
  }
}

async function seedAdminTotals() {
  const reporter = randomUUID();
  sql(`insert into auth.users(id) values ('${reporter}') on conflict do nothing;
    insert into public.profiles(id, handle, role) values ('${reporter}', 'rep_${reporter.slice(0, 8)}', 'user') on conflict do nothing;`);
  const p = await addMeal(reporter, { status: 'ready', agoSec: 3600, photo: true, eatenOffsetMin: 60, caption: 'Report seed' });
  const authSql = `begin;
set local role authenticated;
select set_config('request.jwt.claims', jsonb_build_object('sub', '${reporter}', 'role', 'authenticated')::text, true);`;
  const revObj = sqlJson(`${authSql}
select public.feedback_revision('${p}')::text;
commit;`);
  const m = sql(`select id from public.post_comments where post_id='${p}' and author='model' limit 1;`);
  sql(`${authSql}
select public.save_revision_feedback('${p}', '${m}', '${revObj.fingerprint}', 'down');
select public.record_meal_report('${p}', '${randomUUID()}', '${m}', '${revObj.fingerprint}', 'down', null, 'too_slow', '', array['too_slow']::text[]);
commit;`);
}

if (process.argv[2] === 'cleanup') {
  const f = JSON.parse(await fs.readFile(ledger));
  for (const id of [f.user, f.tipUser, f.statsUser]) {
    if (!id) continue;
    const user = await admin.auth.admin.getUserById(id);
    if (!user.error && user.data.user.email?.startsWith('wait1597-')) {
      await admin.auth.admin.deleteUser(id);
    }
  }
  await fs.rm(sessionFile, { force: true });
  await fs.rm(tipSessionFile, { force: true });
  console.log(JSON.stringify({ cleaned: true }));
} else if (process.argv[2] === 'setup') {
  try {
    await fs.access(ledger);
    throw Error('Preserve the existing ledger; choose a fresh WAIT1597_DIR');
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  await fs.mkdir(dir, { recursive: true });
  const password = randomUUID();
  const email = `wait1597-${randomUUID()}@example.com`;
  const created = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (created.error) throw created.error;
  const user = created.data.user.id;
  const statsUser = randomUUID();
  const tipEmail = `wait1597-tip-${randomUUID()}@example.com`;
  const tipPassword = randomUUID();
  const tipCreated = await admin.auth.admin.createUser({ email: tipEmail, password: tipPassword, email_confirm: true });
  if (tipCreated.error) throw tipCreated.error;
  const tipUser = tipCreated.data.user.id;

  await admin.from('profiles').insert({
    id: user,
    handle: `wait_${user.slice(0, 8)}`,
    role: 'owner',
    hints_seen: ['capture', 'modes', 'thread', 'thumbs', 'wait_tips'],
  });
  await admin.from('profiles').insert({
    id: tipUser,
    handle: `wait_tip_${tipUser.slice(0, 8)}`,
    role: 'user',
    hints_seen: ['capture', 'modes', 'thread', 'thumbs'],
  });

  seedWaitStatsHistory(statsUser);
  await seedAdminTotals();

  const posts = {
    working: await addMeal(user, { status: 'processing', agoSec: 45, photo: true, eatenOffsetMin: 0 }),
    turnOn: await addMeal(user, { status: 'processing', agoSec: 50, photo: true, eatenOffsetMin: 1 }),
    blocked: await addMeal(user, {
      status: 'processing',
      agoSec: 40,
      photo: true,
      eatenOffsetMin: 2,
      failReason: 'fdc: rate limited',
    }),
    longer: await addMeal(user, { status: 'processing', agoSec: 420, photo: true, eatenOffsetMin: 3 }),
    failed: await addMeal(user, {
      status: 'failed',
      agoSec: 300,
      photo: true,
      eatenOffsetMin: 4,
      failReason: 'worker.timeout',
    }),
    ready: await addMeal(user, { status: 'ready', agoSec: 500, photo: true, eatenOffsetMin: 5 }),
    typed: await addMeal(user, { status: 'processing', agoSec: 35, photo: false, eatenOffsetMin: 6 }),
    tipOnly: await addMeal(tipUser, { status: 'processing', agoSec: 40, photo: true, eatenOffsetMin: 0 }),
  };
  posts.mealWorking = posts.working;
  posts.mealReady = posts.ready;

  const fixture = { user, email, password, tipUser, tipEmail, tipPassword, statsUser, posts };
  await fs.writeFile(ledger, JSON.stringify(fixture, null, 2), { mode: 0o600 });
  await writeSession(email, password, sessionFile);
  await writeSession(tipEmail, tipPassword, tipSessionFile);
  console.log(JSON.stringify({ dir, ledger, sessionFile, posts: Object.keys(posts) }));
} else {
  throw Error('Use setup or cleanup');
}