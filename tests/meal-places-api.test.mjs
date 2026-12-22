import test from 'node:test';
import assert from 'node:assert/strict';
import ts from 'typescript';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import * as placeTypes from '../src/lib/places/types.ts';

const postId = '00000000-0000-4000-8000-0000000000aa';
const placeId = '00000000-0000-4000-8000-0000000000bb';

function loadRoute(file, mocks) {
  const source = ts.transpileModule(readFileSync(file, 'utf8'), {
    compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022},
  }).outputText;
  const exports = {};
  const base = {
    '@/lib/supabase/server': {createClient: async () => mocks.db},
    '@/lib/posts/items': {isUuid: value => typeof value === 'string' && /^[0-9a-f-]{36}$/i.test(value)},
    '@/lib/auth/redirect-origin': {authRedirectOrigin: () => true},
    '@/lib/places/types': placeTypes,
  };
  vm.runInNewContext(source, {
    exports,
    Response,
    require(name) {
      if (name in mocks) return mocks[name];
      if (name in base) return base[name];
      throw new Error('missing mock ' + name);
    },
  });
  return exports;
}

test('place APIs refuse signed-out callers and owner meal_place reads stay scoped', async () => {
  const calls = [];
  const ownerDb = {
    auth: {getUser: async () => ({data: {user: {id: 'owner', is_anonymous: false}}})},
    rpc: async (name, args) => {
      calls.push({name, args});
      if (name === 'meal_place') return {data: [{place_id: placeId, name: 'Home', meal_count: 2, has_location: true}], error: null};
      if (name === 'my_places') return {data: [{id: placeId, name: 'Home', meal_count: 2}], error: null};
      if (name === 'move_meal_to_place') return {error: null};
      if (name === 'save_meal_place') return {data: placeId, error: null};
      if (name === 'unlink_meal_place') return {error: null};
      if (name === 'rename_place') return {error: null};
      throw new Error('unexpected ' + name);
    },
  };
  const placeRoute = loadRoute('src/app/api/posts/[id]/place/route.ts', {db: ownerDb});
  const listRoute = loadRoute('src/app/api/places/route.ts', {db: ownerDb});

  const anonDb = {auth: {getUser: async () => ({data: {user: null}})}, rpc: async () => assert.fail('rpc')};
  const anonPlace = loadRoute('src/app/api/posts/[id]/place/route.ts', {db: anonDb});
  assert.equal((await anonPlace.GET(new Request('http://app.invalid/x'), {params: Promise.resolve({id: postId})})).status, 401);
  assert.equal((await loadRoute('src/app/api/places/route.ts', {db: anonDb}).GET()).status, 401);
  const anonRename = loadRoute('src/app/api/places/[id]/route.ts', {db: anonDb});
  assert.equal((await anonRename.POST(new Request('http://app.invalid/x', {
    method: 'POST', headers: {'Content-Type': 'application/json', origin: 'http://app.invalid'},
    body: JSON.stringify({action: 'rename', name: 'Home'}),
  }), {params: Promise.resolve({id: placeId})})).status, 401);

  const got = await placeRoute.GET(new Request('http://app.invalid/x'), {params: Promise.resolve({id: postId})});
  assert.equal(got.status, 200);
  assert.deepEqual(await got.json(), {place_id: placeId, name: 'Home', meal_count: 2, has_location: true});
  assert.equal(calls[0].name, 'meal_place');
  assert.equal(calls[0].args.p_post, postId);

  const list = await listRoute.GET();
  assert.equal(list.status, 200);
  assert.deepEqual((await list.json()).places[0].name, 'Home');

  const move = await placeRoute.POST(new Request('http://app.invalid/x', {
    method: 'POST', headers: {'Content-Type': 'application/json', origin: 'http://app.invalid'},
    body: JSON.stringify({action: 'move', placeId}),
  }), {params: Promise.resolve({id: postId})});
  assert.equal(move.status, 200);
  assert.equal(calls.at(-1).name, 'move_meal_to_place');

  const save = await placeRoute.POST(new Request('http://app.invalid/x', {
    method: 'POST', headers: {'Content-Type': 'application/json', origin: 'http://app.invalid'},
    body: JSON.stringify({action: 'save', name: 'Café', lat: 35.65, lng: 139.7, accuracy_m: 10}),
  }), {params: Promise.resolve({id: postId})});
  assert.equal(save.status, 200);
  assert.equal(calls.at(-1).name, 'save_meal_place');

  const unlink = await placeRoute.POST(new Request('http://app.invalid/x', {
    method: 'POST', headers: {'Content-Type': 'application/json', origin: 'http://app.invalid'},
    body: JSON.stringify({action: 'unlink'}),
  }), {params: Promise.resolve({id: postId})});
  assert.equal(unlink.status, 200);
  assert.equal(calls.at(-1).name, 'unlink_meal_place');

  const renameRoute = loadRoute('src/app/api/places/[id]/route.ts', {db: ownerDb});
  const renamed = await renameRoute.POST(new Request('http://app.invalid/x', {
    method: 'POST', headers: {'Content-Type': 'application/json', origin: 'http://app.invalid'},
    body: JSON.stringify({action: 'rename', name: 'Office'}),
  }), {params: Promise.resolve({id: placeId})});
  assert.equal(renamed.status, 200);
  assert.equal(calls.at(-1).name, 'rename_place');
  assert.equal(calls.at(-1).args.p_name, 'Office');
});

test('place save validates coordinates and unlink maps missing meal to 404', async () => {
  const ownerDb = {
    auth: {getUser: async () => ({data: {user: {id: 'owner', is_anonymous: false}}})},
    rpc: async (name, args) => {
      if (name === 'save_meal_place') {
        if (args.p_lat === 999) return {data: null, error: {code: '23514'}};
        return {data: placeId, error: null};
      }
      if (name === 'unlink_meal_place') return {error: {code: 'P0002'}};
      throw new Error('unexpected ' + name);
    },
  };
  const placeRoute = loadRoute('src/app/api/posts/[id]/place/route.ts', {db: ownerDb});
  const post = (body) => placeRoute.POST(new Request('http://app.invalid/x', {
    method: 'POST', headers: {'Content-Type': 'application/json', origin: 'http://app.invalid'},
    body: JSON.stringify(body),
  }), {params: Promise.resolve({id: postId})});

  let rpcCalls = 0;
  const strictDb = {
    auth: {getUser: async () => ({data: {user: {id: 'owner', is_anonymous: false}}})},
    rpc: async () => { rpcCalls += 1; return {data: placeId, error: null}; },
  };
  const strictRoute = loadRoute('src/app/api/posts/[id]/place/route.ts', {db: strictDb});
  const strictPost = (body) => strictRoute.POST(new Request('http://app.invalid/x', {
    method: 'POST', headers: {'Content-Type': 'application/json', origin: 'http://app.invalid'},
    body: JSON.stringify(body),
  }), {params: Promise.resolve({id: postId})});

  assert.equal((await post({action: 'save', name: 'Home', lat: 35})).status, 400);
  assert.equal((await post({action: 'save', name: 'Home', lat: 91, lng: 0})).status, 400);
  assert.equal((await post({action: 'save', name: 'Home', lat: 0, lng: 0, accuracy_m: -1})).status, 400);
  assert.equal((await post({action: 'save', name: 'Home', lat: 999, lng: 139, accuracy_m: 1})).status, 400);
  rpcCalls = 0;
  assert.equal((await strictPost({action: 'save', name: 'Home', lat: null, lng: null})).status, 400);
  assert.equal(rpcCalls, 0);
  assert.equal((await strictPost({action: 'save', name: 'Home', lat: '', lng: ''})).status, 400);
  assert.equal(rpcCalls, 0);
  assert.equal((await strictPost({action: 'save', name: 'Home', lat: '35', lng: '139'})).status, 400);
  assert.equal(rpcCalls, 0);
  assert.equal((await strictPost({action: 'save', name: 'Home', lat: 0, lng: 0, accuracy_m: null})).status, 400);
  assert.equal(rpcCalls, 0);
  assert.equal((await post({action: 'unlink'})).status, 404);
});