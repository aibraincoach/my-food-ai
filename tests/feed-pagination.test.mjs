// node --import tsx --test tests/feed-pagination.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';
import { createClient } from '@supabase/supabase-js';
import { getFeed, getPostCard } from '../src/lib/posts/feed.ts';
import { encodeFeedCursor, parseFeedCursor } from '../src/lib/posts/feed-cursor.ts';
import { mergeFeedPosts, discoveryLostOverlap } from '../src/lib/posts/feed-order.ts';
import { retryKind } from '../src/lib/posts/retry-kind.ts';

const timestamp = '2026-10-27T12:00:00.123456+00:00';
const uuid = n => `00000000-0000-0000-0000-${String(n).padStart(12, '0')}`;

test('retrying edited meals does not restart the initial analysis', () => {
  assert.equal(retryKind('analyze'), 'analyze');
  assert.equal(retryKind('correct'), 'correct');
  assert.equal(retryKind('recompute'), 'recompute');
  assert.equal(retryKind('card_backfill'), 'recompute');
  assert.equal(retryKind(undefined), null);
  assert.equal(retryKind('unknown'), null);
});

test('refreshing or retrying an older meal preserves chronological order', () => {
  const recent = { id: uuid(2), eaten_at: timestamp, status: 'ready' };
  const older = { id: uuid(1), eaten_at: '2026-10-26T12:00:00.123456+00:00', status: 'failed' };
  const retried = { ...older, status: 'queued' };
  const newest = { id: uuid(3), eaten_at: '2026-10-27T12:00:00.123457+00:00', status: 'queued' };
  const result = mergeFeedPosts([recent, older], [retried, newest]);
  assert.deepEqual(result.map(post => post.id), [newest.id, recent.id, older.id]);
  assert.equal(result[2].status, 'queued');
});

test('21 posts created together all appear once across pages', async () => {
  const rows = Array.from({ length: 21 }, (_, i) => ({ id: uuid(i + 1), eaten_at: timestamp, caption: '', status: 'queued' }));
  const db = createClient('https://fixture.invalid', 'fixture-key', {
    global: { fetch: async input => {
      const url = new URL(input instanceof Request ? input.url : String(input));
      if (url.pathname.endsWith('/intake_logs')) return Response.json([]);
      if (url.pathname.endsWith('/posts') && url.searchParams.get('status')==='eq.ready') return Response.json([]);
      if (url.pathname.endsWith('/saved_meals')) { assert.ok(url.searchParams.has('source_post_id')); return Response.json(null); }
      if (url.pathname.endsWith('/post_media')) return new Response('[]');
      assert.ok(url.pathname.endsWith('/posts'));
      // Model PostgREST's requested sort/filter, rather than hard-code a page.
      const order = url.searchParams.get('order').split(',');
      let selected = [...rows].sort((a, b) => {
        for (const term of order) {
          const [column, direction] = term.split('.');
          const comparison = a[column].localeCompare(b[column]);
          if (comparison) return direction === 'desc' ? -comparison : comparison;
        }
        return 0;
      });
      const filter = url.searchParams.get('or');
      assert.ok(filter.includes("needs_input.is.null,status.eq.failed"),"persisted clarification visibility applies on every page");
      if (filter.includes("eaten_at.lt.")) {
        const boundary = /eaten_at\.lt\.([^,]+),and\(eaten_at\.eq\.([^,]+),id\.lt\.([^)]*)\)/.exec(filter);
        assert.ok(boundary, 'valid composite PostgREST boundary');
        selected = selected.filter(row => row.eaten_at < boundary[1] || (row.eaten_at === boundary[2] && row.id < boundary[3]));
      }
      if (url.searchParams.has('eaten_at')) selected = selected.filter(row => row.eaten_at < url.searchParams.get('eaten_at').slice(3));
      return new Response(JSON.stringify(selected.slice(0, Number(url.searchParams.get('limit')))));
    } },
  });
  const first = await getFeed(db, uuid(99));
  assert.equal(first.posts.length, 20);
  assert.equal(parseFeedCursor(first.nextCursor).eaten_at, timestamp, 'microseconds survive');
  const second = await getFeed(db, uuid(99), first.nextCursor);
  assert.equal(second.posts.length, 1);
  assert.equal(second.nextCursor, null);
  assert.deepEqual([...first.posts, ...second.posts].map(p => p.id), rows.map(p => p.id).reverse());
  // More than one page arrives while discovery/realtime is unavailable.
  const added = Array.from({length:21},(_,i)=>({id:uuid(i+22),eaten_at:'2026-10-28T12:00:00.123456+00:00',caption:'',status:'queued'}));
  rows.push(...added);
  const discovered = [...added].reverse().slice(0,20);
  assert.equal(discoveryLostOverlap(first.posts, discovered, 20), true);
  assert.equal(discoveryLostOverlap([], discovered, 20), true, 'an initially empty feed also gains a pagination cursor');
  assert.equal(discoveryLostOverlap(first.posts, first.posts, 20), false);
  const refreshed = await getFeed(db, uuid(99));
  const recovered = [...refreshed.posts];
  let cursor = refreshed.nextCursor;
  while(cursor){const page=await getFeed(db,uuid(99),cursor);recovered.push(...page.posts);cursor=page.nextCursor;}
  assert.deepEqual(recovered.map(p=>p.id), rows.map(p=>p.id).reverse(), 'fresh cursor recovers all missed rows and older history without duplicates');

});

test('invalid cursor data is rejected before any database request', async () => {
  let requests = 0;
  const db = createClient('https://fixture.invalid', 'fixture-key', { global: { fetch: async () => { requests++; throw new Error('must not query'); } } });
  for (const cursor of ['', '0', timestamp, 'not-json', encodeFeedCursor({ eaten_at: '0', id: uuid(1) }), encodeFeedCursor({ eaten_at: '2026-02-30T00:00:00Z', id: uuid(1) }), encodeFeedCursor({ eaten_at: timestamp, id: 'bad),id.gt.0' })]) {
    await assert.rejects(getFeed(db, uuid(99), cursor), /Invalid cursor/);
  }
  assert.equal(requests, 0);
});

test('uninitialized failure retries initial analysis before pending correction; initialized replay recomputes',()=>{
 assert.equal(retryKind('correct',false),'analyze');assert.equal(retryKind('analyze',false),'analyze');
 assert.equal(retryKind('analyze',true),'recompute');assert.equal(retryKind('correct',true),'correct');
});

test('persisted questions remain hidden while queued but failed answers stay recoverable',async()=>{
 let status='queued';
 const db=createClient('https://fixture.invalid','fixture',{global:{fetch:async input=>{
  const url=new URL(input instanceof Request?input.url:String(input));
  if(url.pathname.endsWith('/intake_logs'))return Response.json([]);
  if(url.pathname.endsWith('/posts')&&url.searchParams.get('status')==='eq.ready')return Response.json([]);
  if(url.pathname.endsWith('/saved_meals')){assert.ok(url.searchParams.has('source_post_id'));return Response.json(null);}
  if(url.pathname.endsWith('/post_media'))return Response.json([]);
  assert.equal(url.searchParams.get('or'),'(needs_input.is.null,status.eq.failed)');
  return Response.json(status==='failed'?{id:uuid(1),caption:'meal',eaten_at:timestamp,status}:null);
 }}});
 assert.equal(await getPostCard(db,uuid(1)),null);
 status='failed';assert.equal((await getPostCard(db,uuid(1))).status,'failed');
});

test('first page limit is six and optional field failures do not hide posts', async () => {
  const rows = Array.from({length: 8}, (_, i) => ({id:uuid(i+1),user_id:uuid(99),eaten_at:timestamp,created_at:timestamp,caption:'meal',status:'ready'}));
  const calls=[];
  const db=createClient('https://fixture.invalid','fixture-key',{global:{fetch:async input=>{
    const url=new URL(input instanceof Request?input.url:String(input)); calls.push(url);
    if(url.pathname.endsWith('/rpc/feedback_revision'))return Response.json({message:'unavailable'},{status:400});
    if(url.pathname.endsWith('/posts')&&url.searchParams.get('status')==='neq.needs_input')return Response.json(rows.slice(0,Number(url.searchParams.get('limit'))));
    return Response.json({message:'auxiliary field unavailable'},{status:400});
  }}});
  const page=await getFeed(db,uuid(99),null,'UTC',6);
  assert.equal(page.posts.length,6);assert.ok(page.nextCursor);
  assert.deepEqual(page.days,[]);
  for(const post of page.posts){assert.equal(post.itemsUnavailable,true);assert.equal(post.photoUrl,null);assert.equal(post.saved_meal_id,null);assert.equal(post.analysisFingerprint,null);assert.deepEqual(post.items,[]);}
  assert.equal(calls.filter(url=>url.pathname.endsWith('/saved_meals')).length,1);
  assert.equal(calls.filter(url=>url.pathname.endsWith('/post_media')).length,1);
  assert.equal(calls.find(url=>url.pathname.endsWith('/current_post_items')).searchParams.get('post_id'),`in.(${rows.slice(0,6).map(row=>row.id).join(',')})`);
});

test('same-tick browser card refreshes share one cancellable server request', async () => {
  const rows=[1,2].map(n=>({id:uuid(n),user_id:uuid(99),caption:'meal',status:'ready',created_at:timestamp,eaten_at:timestamp,items:[],slides:[]}));
  const db=createClient('https://fixture.invalid','fixture',{auth:{persistSession:false,detectSessionInUrl:false,autoRefreshToken:false},global:{fetch:async()=>{throw Error('Browser cards must use the server boundary.');}}});
  const previous=globalThis.window,originalFetch=globalThis.fetch;globalThis.window={};const calls=[];
  globalThis.fetch=async(input,init)=>{const url=new URL(input,'https://app.invalid');calls.push(url);assert.ok(init.signal);assert.equal(init.cache,'no-store');assert.equal(url.pathname,'/api/feed');assert.equal(url.searchParams.get('ids'),[uuid(1),uuid(2)].join(','));return Response.json({posts:rows});};
  try {
    const result=await Promise.all([getPostCard(db,uuid(1),'UTC'),getPostCard(db,uuid(2),'UTC'),getPostCard(db,uuid(1),'UTC')]);
    assert.deepEqual(result.map(post=>post.id),[uuid(1),uuid(2),uuid(1)]);assert.equal(calls.length,1);
  } finally {globalThis.fetch=originalFetch;if(previous===undefined)delete globalThis.window;else globalThis.window=previous;}
});


test('the short Home page captures its discovery IDs before the meal snapshot',async()=>{
 const reads=[];
 const client=createClient('https://fixture.invalid','fixture',{global:{fetch:async input=>{
  const url=new URL(input instanceof Request?input.url:String(input));
  if(url.pathname.endsWith('/posts')){
   if(url.searchParams.get('select')==='id'){reads.push('discovery');return Response.json([{id:'old-off-page'}]);}
   reads.push('page');return Response.json([{id:uuid(1),user_id:uuid(99),status:'queued',caption:'',created_at:timestamp,eaten_at:timestamp}]);
  }
  return Response.json([]);
 }}});
 const page=await getFeed(client,uuid(99),null,'UTC',6,{summaries:false});
 assert.deepEqual(page.discoveryIds,['old-off-page']);assert.deepEqual(reads,['discovery','page'],'an insert committed after the ID read remains unknown and discoverable');
});

for(const failure of ['error','timeout'])test(`sharing badge ${failure} cannot hide the owner's feed`,async()=>{
 const row={id:uuid(1),user_id:uuid(99),eaten_at:timestamp,created_at:timestamp,caption:'Meal',status:'queued'};let badgeReads=0;
 const db=createClient('https://fixture.invalid','fixture',{global:{fetch:async(input,init)=>{
  const url=new URL(input instanceof Request?input.url:String(input));
  if(url.pathname.endsWith('/rpc/owner_meal_link_status')){badgeReads++;if(failure==='error')return Response.json({message:'missing optional RPC'},{status:404});return new Promise((resolve,reject)=>{const signal=init?.signal??(input instanceof Request?input.signal:null);assert.ok(signal);if(signal.aborted)reject(signal.reason);else signal.addEventListener('abort',()=>reject(signal.reason),{once:true});});}
  if(url.pathname.endsWith('/posts'))return Response.json(url.searchParams.get('status')==='neq.needs_input'?[row]:[]);
  return Response.json([]);
 }}});
 const page=await getFeed(db,uuid(99),null,'UTC',6);assert.equal(badgeReads,1);assert.equal(page.posts.length,1);assert.equal(page.posts[0].id,row.id);assert.equal(page.posts[0].shared_by_link,false);
});
