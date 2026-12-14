import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {afterPhoto, pagedRows} from '../src/lib/db/paged.ts';

// A fake post_media table answering (after, limit) in (position, id) order.
function table(rows) {
  const sorted = () => [...rows].sort((a, b) => a.position - b.position || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return (after, limit) => {
    let from = sorted();
    if (after) {
      const [, p, id] = after.match(/^position\.gt\.(\d+),and\(position\.eq\.\d+,id\.gt\.(.+)\)$/);
      from = from.filter(row => row.position > Number(p) || (row.position === Number(p) && row.id > id));
    }
    return Promise.resolve({data: from.slice(0, limit), error: null});
  };
}
const photos = n => Array.from({length: n}, (_, i) => ({id: `m${String(i).padStart(5, '0')}`, position: i % 100}));

test('pagedRows reads past the 1000-row API cap by key and stops on a short page', async () => {
  const all = photos(2350), asked = [];
  const read = table(all);
  const rows = await pagedRows((after, limit) => { asked.push(after); return read(after, limit); });
  assert.equal(rows.length, 2350);
  assert.equal(new Set(rows.map(row => row.id)).size, 2350);
  assert.equal(asked.length, 3);
  assert.equal(asked[0], null);
});

for (const change of ['added', 'removed']) test(`a photo ${change} between pages neither repeats nor drops another row`, async () => {
  const all = photos(1500);
  const read = table(all);
  let pages = 0;
  const rows = await pagedRows((after, limit) => {
    if (pages++ === 1) { if (change === 'added') all.push({id: 'm-new', position: 0}); else all.splice(all.findIndex(row => row.id === 'm00001'), 1); }
    return read(after, limit);
  });
  const ids = rows.map(row => row.id);
  assert.equal(new Set(ids).size, ids.length, 'no row twice');
  for (const row of all) if (row.id !== 'm-new') assert.ok(ids.includes(row.id), row.id + ' kept');
});

test('pagedRows surfaces a page error instead of returning partial rows', async () => {
  const failure = new Error('page failed');
  await assert.rejects(pagedRows(after => Promise.resolve(after ? {data: null, error: failure} : {data: photos(1000), error: null})), /page failed/);
});

test('afterPhoto is the PostgREST filter for rows after a key', () => {
  assert.equal(afterPhoto({position: 3, id: 'abc'}), 'position.gt.3,and(position.eq.3,id.gt.abc)');
});

test('every multi-meal photo read pages by key in (position, id) order', () => {
  for (const path of ['src/lib/posts/feed.ts', 'src/lib/posts/saved.ts', 'src/components/NeedsInputStrip.tsx']) {
    const source = readFileSync(new URL('../' + path, import.meta.url), 'utf8');
    const read = source.match(/pagedRows\(\(after, ?limit\) ?=> ?\{[^}]*from\(['"]post_media['"]\)[^}]*\}/g) ?? [];
    assert.equal(read.length, 1, path + ': one keyed multi-meal read');
    assert.match(read[0], /select\('[^']*position[^']*'\)/, path + ' selects position');
    assert.match(read[0], /\.order\('position'\)\.order\('id'\)\.limit\(limit\)/, path);
    assert.match(read[0], /after ?\? ?page\.or\(after\) ?: ?page/, path);
  }
});

test('the meal photo limit is the same number in SQL and TypeScript', async () => {
  const {MEAL_ATTACHMENT_PHOTO_LIMIT} = await import('../src/lib/posts/attachment-limit.ts');
  const sql = (await import('node:fs')).readFileSync(new URL('../supabase/migrations/0144_queued_photo_attachments.sql', import.meta.url), 'utf8');
  const declared = /function public\.meal_attachment_photo_limit\(\)[^$]*\$\$ select (\d+) \$\$/.exec(sql);
  assert.ok(declared, 'meal_attachment_photo_limit() not found');
  assert.equal(Number(declared[1]), MEAL_ATTACHMENT_PHOTO_LIMIT);
});
