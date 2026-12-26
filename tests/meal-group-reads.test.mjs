import test from 'node:test';
import assert from 'node:assert/strict';
import { mealGroupLinks, isGroupRepresentative, readMealGroupLinks } from '../src/lib/meal-groups/reads.ts';
import { mergeGroupedCard } from '../src/lib/posts/feed.ts';
import { sumNutrition } from '../src/lib/nutrition/totals.ts';

test('members map to their group ordered by position; the first photo is the representative', () => {
  const links = mealGroupLinks([
    { postId: 'p2', groupId: 'g1', position: 1 },
    { postId: 'p1', groupId: 'g1', position: 0 },
    { postId: 'p3', groupId: 'g1', position: 2 },
    { postId: 'q1', groupId: 'g2', position: 0 },
  ]);
  assert.deepEqual(links.get('p1'), { groupId: 'g1', postIds: ['p1', 'p2', 'p3'] });
  assert.deepEqual(links.get('p3'), { groupId: 'g1', postIds: ['p1', 'p2', 'p3'] });
  assert.equal(isGroupRepresentative('p1', links), true);
  assert.equal(isGroupRepresentative('p2', links), false);
  assert.equal(isGroupRepresentative('solo', links), true, 'a post outside any group always shows');
  assert.equal(isGroupRepresentative('q1', links), true);
});

function fakeDb({ first, all, failFirst = false, failAll = false }) {
  return {
    from(table) {
      assert.equal(table, 'meal_group_posts');
      const chain = {
        column: null,
        select() { return chain; },
        in(column) { chain.column = column; return chain; },
        order() { return chain; },
        async range() {
          if (chain.column === 'post_id') return failFirst ? { data: null, error: { message: 'offline' } } : { data: first, error: null };
          return failAll ? { data: null, error: { message: 'offline' } } : { data: all, error: null };
        },
      };
      return chain;
    },
  };
}

test('readMealGroupLinks reads snake_case rows for every group that touches the page', async () => {
  const db = fakeDb({
    first: [{ group_id: 'g1', post_id: 'p2', position: 1 }],
    all: [
      { group_id: 'g1', post_id: 'p1', position: 0 },
      { group_id: 'g1', post_id: 'p2', position: 1 },
      { group_id: 'g1', post_id: 'p3', position: 2 },
    ],
  });
  const links = await readMealGroupLinks(db, ['p2']);
  assert.deepEqual(links.get('p2'), { groupId: 'g1', postIds: ['p1', 'p2', 'p3'] });
  assert.deepEqual(await readMealGroupLinks(db, []), new Map());
});

test('a failed group read shows posts separately instead of failing the page', async () => {
  const errors = [];
  const prior = console.error;
  console.error = (...args) => { errors.push(args); };
  try {
    assert.deepEqual(await readMealGroupLinks(fakeDb({ first: [], all: [], failFirst: true }), ['p1']), new Map());
    assert.deepEqual(await readMealGroupLinks(fakeDb({ first: [{ group_id: 'g1', post_id: 'p1', position: 0 }], all: [], failAll: true }), ['p1']), new Map());
    const throwing = { from() { throw Error('no such table'); } };
    assert.deepEqual(await readMealGroupLinks(throwing, ['p1']), new Map());
    assert.equal(errors.length, 3);
    assert.match(String(errors[0][0]), /Meal group links could not be read/);
  } finally {
    console.error = prior;
  }
});

test('a group card sums every photo’s foods and shows every photo’s slide once', () => {
  const card = (id, caption, items, slides, eaten_at) => ({ id, caption, items, slides, eaten_at, status: 'ready', photoUrl: slides[0]?.url ?? null });
  const p1 = card('p1', '', [{ id: 'i1', calories: 100, protein_g: 5 }], [{ url: 'u1', kind: 'photo' }], '2026-11-22T10:00:00Z');
  const p2 = card('p2', 'Hot pot', [{ id: 'i2', calories: 200, protein_g: 10 }], [{ url: 'u2', kind: 'photo' }], '2026-11-22T10:10:00Z');
  const p3 = card('p3', 'Later', [{ id: 'i3', calories: 300, protein_g: 15 }], [{ url: 'u3', kind: 'photo' }], '2026-11-22T10:20:00Z');
  const byId = new Map([['p1', p1], ['p2', p2], ['p3', p3]]);
  const link = { groupId: 'g1', postIds: ['p1', 'p2', 'p3'] };
  const merged = mergeGroupedCard(p1, link, byId);
  assert.equal(merged.id, 'p1', 'the first photo post stands for the group');
  assert.equal(merged.eaten_at, '2026-11-22T10:00:00Z');
  assert.equal(merged.caption, 'Hot pot', 'first non-empty caption');
  assert.deepEqual(merged.items.map(item => item.id), ['i1', 'i2', 'i3']);
  assert.deepEqual(merged.slides.map(slide => slide.url), ['u1', 'u2', 'u3']);
  assert.deepEqual(merged.group, {
    id: 'g1',
    postIds: ['p1', 'p2', 'p3'],
    eatenAtMin: '2026-11-22T10:00:00Z',
    eatenAtMax: '2026-11-22T10:20:00Z',
  });
  // One meal, but its numbers are the sum of every photo's foods.
  const totals = sumNutrition(merged.items);
  assert.equal(totals.calories, 600);
  assert.equal(totals.protein_g, 30);
  assert.equal(mergeGroupedCard(p1, undefined, byId), p1, 'an ungrouped post is unchanged');
  const again=mergeGroupedCard({...p1,status:'processing',answeredBefore:true,previousItems:[{id:'old'}]},link,byId);
  assert.deepEqual([again.answeredBefore,again.previousItems],[true,undefined],'a group being worked out again shows no old numbers of one part, and no first wait');
});

test('a meal that is not finished says whether it had an answer before; a finished one and a first wait do not',async()=>{
 const {createClient}=await import('@supabase/supabase-js'),{toFeedPost,toFeedPosts,FEED_POST_COLUMNS}=await import('../src/lib/posts/feed.ts');
 const db=createClient('https://fixture.invalid','offline',{global:{fetch:async()=>Response.json([])}});
 const row=(status,analysis_initialized_at)=>({id:'22222222-2222-4222-8222-222222222222',user_id:'11111111-1111-4111-8111-111111111111',status,analysis_initialized_at,caption:'Meal',created_at:'2026-12-17T00:00:00Z',eaten_at:'2026-12-17T00:00:00Z',visibility:'only_me'});
 for(const [status,at,want] of [['processing','2026-12-17T00:01:00Z',true],['failed','2026-12-17T00:01:00Z',true],['processing',null,undefined],['ready','2026-12-17T00:01:00Z',undefined]])
  assert.equal((await toFeedPosts(db,[row(status,at)],'UTC'))[0].answeredBefore,want,status+' '+at);
 assert.match(FEED_POST_COLUMNS,/(^|,)analysis_initialized_at(,|$)/);
});
