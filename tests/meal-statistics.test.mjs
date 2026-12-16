import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

const compile = file => ts.transpileModule(readFileSync(new URL('../' + file, import.meta.url), 'utf8'), {
  compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX},
}).outputText;

function loadStatisticsRoute({stats = null, error = null} = {}) {
  const calls = [];
  const exports = {};
  const db = {rpc: async (name, args) => { calls.push({name, args}); return {data: stats === null ? [] : [stats], error}; }};
  vm.runInNewContext(compile('src/app/api/social/statistics/route.ts'), {
    exports, Response, URL,
    require(name) {
      if (name === '@/lib/social/engagement-route') return {
        engagementHeaders: {'Cache-Control': 'private, no-store'},
        engagementError: status => Response.json({message_code: 'unknownFailure'}, {status}),
        engagementClient: async () => db,
      };
      if (name === '@/lib/social/meal-statistics') return {
        readMealStatistics: async (client, postId, week) => {
          const {data, error} = await client.rpc('read_meal_statistics', {p_post_id: postId, p_this_week: week});
          if (error) throw Error('Meal statistics unavailable');
          return data[0] ?? null;
        },
      };
      if (name === '@/lib/posts/items') return {isUuid: value => typeof value === 'string' && /^[a-f0-9-]{36}$/i.test(value)};
      throw Error('Unexpected dependency ' + name);
    },
  });
  return {get: (path) => exports.GET(new Request('http://localhost:3000' + path)), calls};
}

const postId = '15580000-0000-4000-8000-000000000001';
test('statistics route rejects malformed queries, hides missing rows and returns owner numbers', async () => {
  assert.equal((await loadStatisticsRoute().get('/api/social/statistics?post=bad')).status, 400);
  assert.equal((await loadStatisticsRoute().get('/api/social/statistics?period=year')).status, 400);
  const missing = loadStatisticsRoute();
  assert.equal((await missing.get('/api/social/statistics?post=' + postId)).status, 404);
  assert.deepEqual(missing.calls[0], {name: 'read_meal_statistics', args: {p_post_id: postId, p_this_week: true}});
  const found = loadStatisticsRoute({stats: {views: 128, link_opens: 9, likes: 2, comments: 1, new_followers: 1}});
  const response = await found.get('/api/social/statistics?period=week');
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {views: 128, link_opens: 9, likes: 2, comments: 1, new_followers: 1});
  assert.deepEqual(found.calls[0], {name: 'read_meal_statistics', args: {p_post_id: null, p_this_week: true}});
});

function loadRecorder({requestHeaders = {}, headersError = false} = {}) {
  const pending = [], rpcCalls = [], warnings = [];
  let fail = false;
  const exports = {};
  vm.runInNewContext(compile('src/lib/social/meal-statistics.ts'), {
    exports, URL, console: {warn: message => warnings.push(message)},
    require(name) {
      if (name === 'server-only') return {};
      if (name === 'next/server') return {after: callback => pending.push(callback)};
      if (name === 'next/headers') return {headers: async () => { if (headersError) throw Error('no request scope'); return new Headers(requestHeaders); }};
      if (name === '@/lib/cancellation') return {abortSignals: {timeout: () => new AbortController().signal}};
      if (name === '@/lib/supabase/admin') return {createAdminClient: () => ({rpc: async (name, args) => {
        rpcCalls.push({name, args});
        return {error: fail ? {message: 'down'} : null};
      }})};
      throw Error('Unexpected dependency ' + name);
    },
  });
  return {record: exports.recordServedMeals, pending, rpcCalls, warnings, setFail: value => { fail = value; }};
}

test('recordServedMeals skips Next router and browser prefetch renders and counts real requests', async () => {
  for (const [header, value] of [['next-router-prefetch', '1'], ['next-router-segment-prefetch', '/_tree'], ['purpose', 'prefetch'], ['sec-purpose', 'prefetch;prerender'], ['sec-purpose', 'Prefetch; Prerender']]) {
    const prefetched = loadRecorder({requestHeaders: {[header]: value}});
    prefetched.record(['id-1'], Promise.resolve('viewer-1'));
    await prefetched.pending[0]();
    assert.equal(prefetched.rpcCalls.length, 0, header + ' prefetch must not record');
  }
  for (const headers of [{'next-action': 'abc'}, {'next-router-state-tree': encodeURIComponent(JSON.stringify(['', {}, null, 'refetch', 82]))}]) {
    const rerender = loadRecorder({requestHeaders: headers});
    rerender.record(['id-1'], Promise.resolve('viewer-1'));
    await rerender.pending[0]();
    assert.equal(rerender.rpcCalls.length, 0, JSON.stringify(headers) + ' re-render must not record');
  }
  for (const headers of [
    {rsc: '1'},
    {rsc: '1', 'next-router-state-tree': encodeURIComponent(JSON.stringify(['', {children: ['social', {children: ['__PAGE__', {}, null, null, 162]}, null, 'refetch', 98]}, null, null, 82]))},
    {rsc: '1', 'next-router-state-tree': '%E0%A4%A'},
    {rsc: '1', 'next-router-state-tree': 'not-json'},
  ]) {
    const shown = loadRecorder({requestHeaders: headers});
    shown.record(['id-1'], Promise.resolve('viewer-1'));
    await shown.pending[0]();
    assert.equal(shown.rpcCalls.length, 1, JSON.stringify(headers) + ' navigation must record once');
  }
});

test('recordServedMeals records when request headers are unavailable and never leaves a skipped viewer rejection unhandled', async () => {
  const noScope = loadRecorder({headersError: true});
  noScope.record(['id-1'], Promise.resolve('viewer-1'));
  await noScope.pending[0]();
  assert.equal(noScope.rpcCalls.length, 1);
  assert.equal(noScope.warnings.length, 1);
  assert.match(noScope.warnings[0], /request headers unavailable/);

  const prefetched = loadRecorder({requestHeaders: {'next-router-prefetch': '1'}});
  prefetched.record(['id-1'], Promise.reject(Error('auth down')));
  await prefetched.pending[0]();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(prefetched.rpcCalls.length, 0);
});

test('recordServedMeals dedupes and chunks at the 40-id SQL cap', async () => {
  const r = loadRecorder();
  const ids = Array.from({length: 45}, (_, i) => 'id-' + i);
  r.record([...ids, 'id-0', 'id-1'], Promise.resolve('viewer-1'));
  assert.equal(r.pending.length, 1);
  await r.pending[0]();
  assert.equal(r.rpcCalls.length, 2);
  assert.equal(r.rpcCalls[0].args.p_post_ids.length, 40);
  assert.equal(r.rpcCalls[1].args.p_post_ids.length, 5);
  assert.equal(new Set([...r.rpcCalls[0].args.p_post_ids, ...r.rpcCalls[1].args.p_post_ids]).size, 45);
  assert.equal(r.rpcCalls[0].args.p_viewer_id, 'viewer-1');
  assert.equal(r.rpcCalls[0].args.p_view, true);
  assert.equal(r.rpcCalls[0].args.p_link_open, false);
});

test('recordServedMeals counts signed-out views, skips unknown viewers and swallows failures', async () => {
  const signedOut = loadRecorder();
  signedOut.record(['id-1'], Promise.resolve(null), 'link-open');
  await signedOut.pending[0]();
  assert.equal(signedOut.rpcCalls.length, 1);
  assert.equal(signedOut.rpcCalls[0].args.p_viewer_id, null);
  assert.equal(signedOut.rpcCalls[0].args.p_view, false);
  assert.equal(signedOut.rpcCalls[0].args.p_link_open, true);

  const unknown = loadRecorder();
  unknown.record(['id-1'], Promise.resolve(undefined));
  await unknown.pending[0]();
  assert.equal(unknown.rpcCalls.length, 0);

  const failed = loadRecorder();
  failed.setFail(true);
  failed.record(['id-1'], Promise.resolve(null));
  await failed.pending[0]();
  assert.deepEqual(failed.warnings, ['Meal statistics unavailable']);

  const empty = loadRecorder();
  empty.record([], Promise.resolve(null));
  assert.equal(empty.pending.length, 0);
});
