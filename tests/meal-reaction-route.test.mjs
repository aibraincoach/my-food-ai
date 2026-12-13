import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import ts from 'typescript';

const meal = '38d71c08-80f0-4f78-947a-64b8d13a8299';
const comment = 'bc667311-dbb5-4a7c-9ea0-dfa01f571ecc';
const origin = 'https://meal.example';
const context = {params: Promise.resolve({id: meal})};
const source = readFileSync(new URL('../src/app/api/social/reactions/[id]/route.ts', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, {compilerOptions: {module: ts.ModuleKind.CommonJS}}).outputText;

function fixture({user = null, claims = null, rpcResult = () => ({data: null, error: null})} = {}) {
  const calls = [];
  const exports = {};
  const mocks = {
    '@/lib/agents/request-body': {readAgentText: request => request.text()},
    '@/lib/auth/redirect-origin': {authRedirectOrigin: value => value === origin ? value : null},
    '@/lib/cancellation': {abortSignals: {timeout: AbortSignal.timeout}},
    '@/lib/posts/items': {isUuid: value => [meal, comment].includes(value)},
    '@/lib/supabase/server': {createClient: async () => ({
      auth: {
        getClaims: async () => ({data: claims ? {claims} : null}),
        getUser: async () => ({data: {user}}),
      },
      rpc: async (name, args) => {
        calls.push(JSON.parse(JSON.stringify({name, args})));
        return rpcResult(name);
      },
    })},
  };
  runInNewContext(compiled, {
    exports, Response, URL, Buffer,
    require(name) { assert.ok(name in mocks, name); return mocks[name]; },
  });
  return {...exports, calls};
}

function request(body, site = 'same-origin') {
  return new Request(origin + '/api/social/reactions/' + meal, {
    method: 'POST',
    headers: {origin, 'sec-fetch-site': site, 'content-type': 'application/json'},
    body: JSON.stringify(body),
  });
}

test('anonymous opens retain public read-only comments but cannot write', async () => {
  const counts = {comments: [{id: comment}], like_count: 4, liked_by_me: false, comment_count: 1};
  const api = fixture({rpcResult: () => ({data: counts})});
  const read = await api.GET(new Request(origin), context);
  assert.equal(read.headers.get('Cache-Control'), 'private, no-store');
  assert.deepEqual(await read.json(), {...counts, comment_full: false, can_write: false, has_more: false});
  assert.equal((await api.POST(request({kind: 'like', liked: true}), context)).status, 401);
  assert.deepEqual(api.calls.map(call => call.name), ['read_meal_reactions']);
});

test('unavailable meal returns 404 and cross-site writes never enter the RPC', async () => {
  const api = fixture({user: {id: 'viewer'}});
  assert.equal((await api.GET(new Request(origin), context)).status, 404);
  assert.equal((await api.POST(request({kind: 'like', liked: true}, 'cross-site'), context)).status, 403);
  assert.deepEqual(api.calls.map(call => call.name), ['read_meal_reactions']);
});

test('a queued comment stays pending and a model refusal has its own code', async () => {
  const api = fixture({user: {id: 'viewer'}, rpcResult: name => ({data: name === 'add_meal_comment' ? comment : 'blocked'})});
  const created = await api.POST(request({kind: 'comment', text: 'Looks great'}), context);
  assert.equal(created.status, 202);
  assert.deepEqual(await created.json(), {id: comment, status: 'pending'});
  const status = await api.GET(new Request(origin + '/?status=' + comment), context);
  assert.equal(status.status, 422);
  assert.deepEqual(await status.json(), {code: 'moderation_refused'});
  assert.deepEqual(api.calls.at(-1).args, {p_post_id: meal, p_comment_id: comment});
});

test('the minute throttle and permanent meal cap have distinct codes', async () => {
  for (const [code, status, result] of [['PT429', 429, 'rate_limited'], ['PT409', 409, 'meal_comment_limit']]) {
    const api = fixture({user: {id: 'viewer'}, rpcResult: () => ({error: {code}})});
    const response = await api.POST(request({kind: 'comment', text: 'Looks great'}), context);
    assert.equal(response.status, status);
    assert.deepEqual(await response.json(), {code: result});
  }
});
