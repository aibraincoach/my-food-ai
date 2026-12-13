import assert from 'node:assert/strict';
import test from 'node:test';
import {readDiscoverCards} from '../src/lib/social/discover-read.ts';

const card = (n, extra = {}) => ({id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`, handle: 'sora', avatar_url: null,
  eaten_at: `2026-12-13T10:${String(59 - n).padStart(2, '0')}:00Z`, caption: '', visibility: 'everyone', example: false,
  photos: [], items: [], follow_state: 'none', ...extra});
const db = (rows, seen = []) => ({rpc: (name, args) => { seen.push([name, args]); return Promise.resolve({data: rows, error: null}); }});

test('discover reads 21 to show 20 with a cursor, newest first', async () => {
  const seen = [];
  const page = await readDiscoverCards(db(Array.from({length: 21}, (_, i) => card(i)), seen));
  assert.deepEqual(seen, [['read_discover_meals', {p_before_eaten: null, p_before_id: null, p_limit: 21}]]);
  assert.equal(page.cards.length, 20);
  assert.ok(page.next);
  const last = await readDiscoverCards(db([card(1, {follow_state: 'pending'})]));
  assert.equal(last.next, null);
  assert.equal(last.cards[0].follow_state, 'pending');
});

test('discover refuses anything that is not a public, non-example card with a known follow state', async () => {
  for (const bad of [{visibility: 'followers'}, {example: true}, {follow_state: 'accepted'}, {follow_state: undefined}]) {
    await assert.rejects(readDiscoverCards(db([card(1, bad)])), /Invalid discover/);
  }
  await assert.rejects(readDiscoverCards({rpc: () => Promise.resolve({data: null, error: {message: 'x'}})}), /could not be read/);
  await assert.rejects(readDiscoverCards(db([]), 'not-a-cursor'));
});
