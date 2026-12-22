// Named meal places are owner-only (#1592). Feed, Discover, share links, statistics
// and owner MCP reads must not surface place names or place_id.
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
import {readPublicFeed} from '../src/lib/social/public-feed.ts';
import {readPublicMeals} from '../src/lib/social/public-read.ts';

const PLACE_MARKERS = ['owner_places', 'meal_place', 'place_id', '"Home"', 'save_meal_place'];

function fakeDb() {
  const tables = [];
  const rpcs = [];
  const chain = table => {
    tables.push(table);
    if (table === 'owner_places') throw new Error('exposure read owner_places');
    const builder = {
      select() { return builder; }, is() { return builder; }, eq() { return builder; }, neq() { return builder; },
      in() { return builder; }, or() { return builder; }, order() { return builder; }, limit() { return builder; },
      range() { return builder; }, abortSignal() { return builder; },
      maybeSingle() { return Promise.resolve({data: null, error: null}); },
      single() { return Promise.resolve({data: null, error: null}); },
      insert() { return Promise.resolve({data: [], error: null}); },
      then(resolve) { return Promise.resolve({data: [], error: null}).then(resolve); },
    };
    return builder;
  };
  return {
    tables, rpcs,
    from: chain,
    rpc: async name => {
      rpcs.push(name);
      if (/meal_place|my_places|save_meal_place|owner_places/i.test(name)) throw new Error('exposure rpc ' + name);
      if (name === 'read_meal_share_link') {
        return {data: {id: 'meal-1', caption: 'Lunch', eaten_at: '2026-12-17T12:00:00Z', show_name: false, handle: null, avatar_url: null, photos: [], items: []}, error: null};
      }
      if (name === 'read_meal_statistics') return {data: [{views: 1, link_opens: 0, likes: 0, comments: 0, new_followers: 0}], error: null};
      return {data: [], error: null};
    },
  };
}

test('public meal surfaces and list_meals contain no place names or place RPCs', async () => {
  const db = fakeDb();
  const outputs = JSON.stringify({
    feed: await getFeed(db, 'owner'),
    discoverMeals: await readDiscoverMeals(db, null),
    discoverPeople: await readDiscoverPeople(db, null),
    profileCards: await readProfileCards(db, 'someone'),
    profileGrid: await getProfileGrid(db, 'owner'),
    socialPerson: await readSocialPerson(db, 'someone'),
    socialCards: await readSocialCards(db),
    link: await readLinkMeal(new Request('http://local/s/' + 'A'.repeat(22)), 'A'.repeat(22), db, false),
    statistics: await readMealStatistics(db, 'meal-1', false),
    mcp: await listMeals({userId: 'owner', tokenId: 'token', mode: 'read_only'}, {}, db),
    publicFeed: await readPublicFeed(db, null),
    publicMeals: await readPublicMeals(db, ['00000000-0000-4000-8000-0000000000aa']),
  });
  for (const marker of PLACE_MARKERS) assert.equal(outputs.includes(marker), false, marker);
  assert.equal(db.tables.includes('owner_places'), false);
});

test('owner MCP catalog refuses owner_places and post_locations.place_id', () => {
  const root = path.resolve(new URL('..', import.meta.url).pathname);
  const ownerTables = fs.readFileSync(path.join(root, 'src/lib/agents/owner-tables.ts'), 'utf8');
  assert.match(ownerTables, /REFUSED_TABLES[^;]*owner_places/);
  assert.match(ownerTables, /REFUSED_COLUMNS[^;]*post_locations\.place_id/);
  for (const surface of [
    'src/lib/posts/feed.ts', 'src/lib/social/read.ts', 'src/lib/social/discover.ts', 'src/lib/social/public-feed.ts',
    'src/lib/social/public-read.ts', 'src/lib/sharing/link-read.ts', 'src/lib/social/meal-statistics.ts',
    'src/lib/agents/ops.ts', 'src/lib/posts/grid.ts', 'src/lib/admin/console.ts',
  ]) {
    const source = fs.readFileSync(path.join(root, surface), 'utf8');
    assert.doesNotMatch(source, /owner_places|meal_place|my_places/, surface);
  }
});