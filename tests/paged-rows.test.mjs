import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {pagedRows} from '../src/lib/db/paged.ts';

test('pagedRows reads past the 1000-row API cap in stable pages and stops on a short page', async () => {
  const all = Array.from({length: 2350}, (_, i) => ({id: i}));
  const asked = [];
  const rows = await pagedRows((from, to) => { asked.push([from, to]); return Promise.resolve({data: all.slice(from, to + 1), error: null}); });
  assert.equal(rows.length, 2350);
  assert.deepEqual(asked, [[0, 999], [1000, 1999], [2000, 2999]]);
});

test('pagedRows surfaces the first page error instead of returning partial rows', async () => {
  const failure = new Error('page failed');
  await assert.rejects(pagedRows(from => Promise.resolve(from ? {data: null, error: failure} : {data: Array(1000).fill({}), error: null})), /page failed/);
});

test('multi-meal photo reads page with a stable order (100 photos per meal × a page of meals exceeds 1000 rows)', () => {
  for (const path of ['src/lib/posts/feed.ts', 'src/lib/posts/saved.ts', 'src/components/NeedsInputStrip.tsx']) {
    const source = readFileSync(new URL('../' + path, import.meta.url), 'utf8');
    const read = source.match(/[^;{}]*from\(['"]post_media['"]\)[^;]*\.in\(['"]post_id['"][^;]*;/g) ?? [];
    assert.ok(read.length, path + ': multi-meal read not found');
    for (const query of read) {
      assert.match(query, /pagedRows/, path);
      assert.match(query, /\.order\(['"]position['"]\)\.order\(['"]id['"]\)\.range\(from,\s*to\)/, path);
    }
  }
});
