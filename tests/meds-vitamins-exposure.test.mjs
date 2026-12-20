// Meds & vitamins entries are a separate owner-only table, not a post: the
// feed, Discover, profile, share link, statistics and /mcp list_meals never see them.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {getFeed} from '../src/lib/posts/feed.ts';
import {readDiscoverMeals, readDiscoverPeople} from '../src/lib/social/discover.ts';
import {readProfileCards, readSocialCards, readSocialPerson} from '../src/lib/social/read.ts';
import {readLinkMeal} from '../src/lib/sharing/link-read.ts';
import {readMealStatistics} from '../src/lib/social/meal-statistics.ts';
import {getProfileGrid} from '../src/lib/posts/grid.ts';
import {listMeals} from '../src/lib/agents/ops.ts';

const MED_NAMES = ['Magnesium', 'Semaglutide'];
const secret = 'A'.repeat(22);

function fakeDb() {
  const tables = [], rpcs = [];
  const chain = (table) => {
    tables.push(table);
    if (table === 'meds_vitamins') throw Error('Exposure surface read meds_vitamins');
    const result = {data: [], error: null, status: 200};
    const builder = {
      select() { return builder; }, is() { return builder; }, eq() { return builder; }, neq() { return builder; },
      in() { return builder; }, or() { return builder; }, order() { return builder; }, limit() { return builder; },
      range() { return builder; }, abortSignal() { return builder; }, maybeSingle() { return Promise.resolve({data: null, error: null}); },
      single() { return Promise.resolve({data: null, error: null}); },
      insert() { return Promise.resolve({data: [], error: null}); },
      then(resolve, reject) { return Promise.resolve(result).then(resolve, reject); },
    };
    return builder;
  };
  return {
    tables, rpcs,
    from: chain,
    rpc: async (name, args) => {
      rpcs.push(name);
      if (/meds/i.test(name)) throw Error('Exposure surface called a meds RPC');
      if (name === 'read_meal_share_link') return {data: {id: 'meal-1', caption: 'Lunch', eaten_at: '2026-12-17T12:00:00Z', show_name: false, handle: null, avatar_url: null, photos: [], items: []}, error: null};
      if (name === 'read_meal_statistics') return {data: [{views: 1, link_opens: 0, likes: 0, comments: 0, new_followers: 0}], error: null};
      return {data: [], error: null};
    },
  };
}

test('feed, Discover, profile, share link, statistics and list_meals answers contain no meds entries', async () => {
  const db = fakeDb();
  const feed = await getFeed(db, 'owner');
  const discoverMeals = await readDiscoverMeals(db, null);
  const discoverPeople = await readDiscoverPeople(db, null);
  const profileCards = await readProfileCards(db, 'someone');
  const profileGrid = await getProfileGrid(db, 'owner');
  const socialPerson = await readSocialPerson(db, 'someone');
  const socialCards = await readSocialCards(db);
  const link = await readLinkMeal(new Request('http://local/s/' + secret), secret, db, false);
  const statistics = await readMealStatistics(db, 'meal-1', false);
  const mcp = await listMeals({userId: 'owner', tokenId: 'token', mode: 'read_only'}, {}, db);
  const outputs = JSON.stringify({feed, discoverMeals, discoverPeople, profileCards, profileGrid, socialPerson, socialCards, link, statistics, mcp});
  for (const name of MED_NAMES) assert.equal(outputs.includes(name), false, name);
  assert.equal(db.tables.includes('meds_vitamins'), false);
  assert.equal(db.rpcs.some(name => /meds/i.test(name)), false);
  assert.equal(link.status, 200);
  assert.deepEqual(mcp.meals, []);
});

test('only the meds storage and day readers reference the owner-only table', () => {
  const root = path.resolve(new URL('..', import.meta.url).pathname);
  const hits = [];
  const walk = dir => {
    for (const entry of fs.readdirSync(dir, {withFileTypes: true})) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (/\.(ts|tsx)$/.test(entry.name) && fs.readFileSync(full, 'utf8').includes('meds_vitamins')) hits.push(path.relative(root, full));
    }
  };
  walk(path.join(root, 'src'));
  assert.deepEqual(hits.sort(), ['src/lib/agents/owner-tables.ts', 'src/lib/meds/store.ts']);
 assert.match(fs.readFileSync(path.join(root, 'src/lib/agents/owner-tables.ts'), 'utf8'), /REFUSED_TABLES[^;]*meds_vitamins/);
  for (const surface of ['src/lib/posts/feed.ts', 'src/lib/social/read.ts', 'src/lib/social/public-read.ts', 'src/lib/social/discover.ts', 'src/lib/sharing/link-read.ts', 'src/lib/social/meal-statistics.ts', 'src/lib/agents/ops.ts', 'src/lib/posts/grid.ts']) {
    const source = fs.readFileSync(path.join(root, surface), 'utf8');
    assert.doesNotMatch(source, /meds_vitamins/, surface);
  }
  const migrations = path.join(root, 'supabase/migrations');
  for (const name of fs.readdirSync(migrations).filter(name => name.endsWith('.sql') && name !== '0172_meds_vitamins.sql')) {
    assert.doesNotMatch(fs.readFileSync(path.join(migrations, name), 'utf8'), /meds_vitamins/, name);
  }
});
