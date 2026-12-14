// Disposable local DB only. #1771: a leftovers photo needs a food photo of the meal's own. Before 0157 a meal
// without one gave the leftovers photo position 0, and complete failed on post_media_not_eaten_photo every time.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import test from 'node:test';

const url = process.env.SUPABASE_DB_URL;
const psql = sql => spawnSync('psql', ['-X', '-qAt', '-v', 'ON_ERROR_STOP=1', '--dbname', url], { input: sql, encoding: 'utf8', timeout: 60000 });

function fixture(media) {
  assert.ok(url && ['localhost', '127.0.0.1'].includes(new URL(url).hostname), 'Disposable local database only');
  const user = randomUUID(), post = randomUUID(), stage = randomUUID(), stagePath = `${user}/${stage}/0.jpg`;
  const rows = media.map(([position, kind, notEaten]) => `('${post}','${user}/${post}/${position}.${kind === 'card' ? 'png' : 'jpg'}',${position},'${kind}',${notEaten})`).join(',');
  return { user, post, stage, stagePath, sql: `begin;
insert into auth.users(id,email) values('${user}','r1771-${user.slice(0, 8)}.invalid');
insert into public.profiles(id,handle) values('${user}','r1771_${user.slice(0, 8)}');
insert into public.posts(id,user_id,status,analysis_initialized_at) values('${post}','${user}','ready',now());
${rows ? `insert into public.post_media(post_id,storage_path,position,kind,not_eaten) values${rows};` : ''}
insert into public.jobs(post_id,kind,priority,status,run_after,payload) values(null,'media_cleanup',200,'queued',now()+interval '3 hours',
  jsonb_build_object('owner_id','${user}','deleted_post_id','${stage}','paths',jsonb_build_array('${stagePath}','${user}/${stage}/0.feed.jpg')));
insert into storage.objects(bucket_id,name) values('media','${stagePath}'),('media','${user}/${stage}/0.feed.jpg');
` };
}
const prepare = (f, notEaten) => `select public.prepare_post_photo_attachment('${f.post}','${f.user}','${f.stagePath}',${notEaten});`;
const refusedAt = (statement, label) => `do $$begin ${statement.replace(/^select /, 'perform ')} raise exception '${label} was accepted'; exception when sqlstate '22023' then
  if sqlerrm<>'Leftovers need a meal photo' then raise; end if; end$$;`;

for (const [label, media] of [
  ['a text or barcode meal (generated card only)', [[0, 'card', false]]],
  ['a meal whose only photo is a leftovers photo', [[0, 'card', false], [1, 'photo', true]]],
]) test(`${label} refuses a leftovers photo before anything is reserved`, () => {
  const f = fixture(media);
  const result = psql(`${f.sql}${refusedAt(prepare(f, true), 'Leftovers on ' + label.replace(/'/g, ''))}
select 'reserved:'||count(*) from public.post_photo_attachments where post_id='${f.post}';
select 'leases:'||count(*) from public.jobs where kind='media_cleanup' and payload->>'deleted_post_id'='${f.post}';
rollback;`);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /reserved:0/);
  assert.match(result.stdout, /leases:0/);
});

test('a meal with a food photo still takes leftovers, and a food photo is never refused', () => {
  const f = fixture([[0, 'photo', false], [1, 'card', false]]);
  const result = psql(`${f.sql}select 'leftovers:'||position||':'||not_eaten from public.prepare_post_photo_attachment('${f.post}','${f.user}','${f.stagePath}',true);
rollback;`);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /leftovers:1:true/);
  const text = fixture([[0, 'card', false]]);
  const food = psql(`${text.sql}select 'food:'||position||':'||not_eaten from public.prepare_post_photo_attachment('${text.post}','${text.user}','${text.stagePath}',false);
rollback;`);
  assert.equal(food.status, 0, food.stderr);
  assert.match(food.stdout, /food:0:false/);
});

test('completion refuses a leftovers photo whose meal lost its food photo after the reservation', () => {
  const f = fixture([[0, 'photo', false]]);
  // psql variables are not substituted inside $$ blocks, so the attachment id travels in a session setting.
  const result = psql(`${f.sql}select set_config('r1771.attachment',id::text,true) from public.prepare_post_photo_attachment('${f.post}','${f.user}','${f.stagePath}',true);
insert into storage.objects(bucket_id,name) select 'media',target_path from public.post_photo_attachments where id=current_setting('r1771.attachment')::uuid;
insert into storage.objects(bucket_id,name) select 'media',replace(target_path,'.jpg','.feed.jpg') from public.post_photo_attachments where id=current_setting('r1771.attachment')::uuid;
delete from public.post_media where post_id='${f.post}' and kind='photo' and not not_eaten;
${refusedAt(`select public.complete_post_photo_attachment(current_setting('r1771.attachment')::uuid,'${f.user}',10,10);`, 'Completion without a food photo')}
select 'media:'||count(*) from public.post_media where post_id='${f.post}';
rollback;`);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /media:0/);
});

// The rule lives in row triggers, so a later migration that redefines either function (as #1743's 0144 does)
// cannot drop it. Re-apply the newest definition of each function after 0157 and check again.
const migrations = new URL('../../supabase/migrations/', import.meta.url);
function newestDefinition(name) {
  for (const file of readdirSync(migrations).filter(f => f.endsWith('.sql')).sort().reverse()) {
    const text = readFileSync(new URL(file, migrations), 'utf8');
    const start = text.search(new RegExp(`create (or replace )?function public\\.${name}\\(`));
    if (start < 0) continue;
    const end = text.indexOf('end $$;', start);
    assert.ok(end > start, `${file} defines ${name} without a closing body`);
    return text.slice(start, end + 'end $$;'.length).replace(/^create function/, 'create or replace function');
  }
  throw Error(`No migration defines ${name}`);
}
test('the rule holds after the newest prepare and complete definitions are applied again', () => {
  const f = fixture([[0, 'card', false]]);
  const redefine = `${newestDefinition('prepare_post_photo_attachment')}\n${newestDefinition('complete_post_photo_attachment')}\n`;
  const result = psql(`${f.sql}${redefine}${refusedAt(prepare(f, true), 'Leftovers after a redefinition')}
select 'reserved:'||count(*) from public.post_photo_attachments where post_id='${f.post}';
rollback;`);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /reserved:0/);
});

test('marking photos as leftovers keeps working while the meal has a food photo, and is refused without one', () => {
  const f = fixture([[0, 'photo', false], [1, 'photo', false], [2, 'card', false]]);
  const result = psql(`${f.sql}update public.post_media set not_eaten=true where post_id='${f.post}' and position=1;
select 'marked:'||count(*) from public.post_media where post_id='${f.post}' and not_eaten;
update public.post_media set position=3 where post_id='${f.post}' and position=0;
${refusedAt(`update public.post_media set not_eaten=true where post_id='${f.post}' and position=3;`, 'Marking the last food photo as leftovers')}
-- A legacy leftovers-only meal (written before 0157, so with triggers off here): an update that leaves not_eaten as it was passes.
set session_replication_role=replica;
update public.post_media set not_eaten=true where post_id='${f.post}' and position=3;
set session_replication_role=origin;
update public.post_media set not_eaten=true,width=width where post_id='${f.post}' and position=3;
select 'legacy:'||count(*) from public.post_media where post_id='${f.post}' and kind='photo' and not not_eaten;
rollback;`);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /marked:1/);
  assert.match(result.stdout, /legacy:0/);
});
