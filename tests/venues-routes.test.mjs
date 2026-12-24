// #1592: venue lookup/search and meal-venue API routes.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import * as validation from '../src/lib/venues/validation.ts';

const source = path => ts.transpileModule(readFileSync(new URL('../' + path, import.meta.url), 'utf8'), {
  compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022},
}).outputText;
const uuid = n => `10000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
function loadRoute(path, deps) {
  const exports = {};
  vm.runInNewContext(source(path), {exports, Response, URL, console, require(name) {
    if (name in deps) return deps[name];
    throw Error('Unexpected import ' + name);
  }});
  return exports;
}
const venue = {id: 'gers-1', name: 'Spillstone Coffee', category: 'coffee_shop', address: '12 Jalan A', lat: 3.15, lng: 101.7, confidence: 0.95, source: 'meta'};
const result = {...venue, distance_m: 42.5};

test('nearby and search routes require an owner session and validate point and query', async () => {
  for (const user of [null, {id: uuid(9), is_anonymous: true}]) {
    const route = loadRoute('src/app/api/venues/nearby/route.ts', {
      '@/lib/supabase/server': {createClient: async () => ({auth: {getUser: async () => ({data: {user}})}})},
      '@/lib/venues/service': {lookupNearbyVenues: async () => { throw Error('must not look up'); }},
      '@/lib/venues/rate-limit': {venueLookupAllowed: () => true},
    });
    assert.equal((await route.GET(new Request('http://app.invalid/api/venues/nearby?lat=3.15&lng=101.7'))).status, 401);
  }
  const calls = [];
  const nearby = loadRoute('src/app/api/venues/nearby/route.ts', {
    '@/lib/supabase/server': {createClient: async () => ({auth: {getUser: async () => ({data: {user: {id: uuid(1)}}})}})},
    '@/lib/venues/service': {lookupNearbyVenues: async point => { calls.push(point); return {ok: true, venues: [result]}; }},
    '@/lib/venues/rate-limit': {venueLookupAllowed: () => true},
  });
  assert.equal((await nearby.GET(new Request('http://app.invalid/api/venues/nearby?lat=x&lng=101.7'))).status, 400);
  const ok = await nearby.GET(new Request('http://app.invalid/api/venues/nearby?lat=3.15&lng=101.7'));
  assert.equal(ok.status, 200);
  assert.deepEqual(await ok.json(), {venues: [result]});
  assert.deepEqual(JSON.parse(JSON.stringify(calls)), [{lat: 3.15, lng: 101.7}]);
  const down = loadRoute('src/app/api/venues/nearby/route.ts', {
    '@/lib/supabase/server': {createClient: async () => ({auth: {getUser: async () => ({data: {user: {id: uuid(1)}}})}})},
    '@/lib/venues/service': {lookupNearbyVenues: async () => ({ok: false, reason: 'unavailable'})},
    '@/lib/venues/rate-limit': {venueLookupAllowed: () => true},
  });
  assert.equal((await down.GET(new Request('http://app.invalid/api/venues/nearby?lat=3.15&lng=101.7'))).status, 503);

  const search = loadRoute('src/app/api/venues/search/route.ts', {
    '@/lib/supabase/server': {createClient: async () => ({auth: {getUser: async () => ({data: {user: {id: uuid(1)}}})}})},
    '@/lib/venues/service': {lookupVenuesByName: async (_point, query) => query === 'none' ? {ok: true, venues: []} : {ok: true, venues: [result]}},
    '@/lib/venues/rate-limit': {venueLookupAllowed: () => true},
  });
  assert.equal((await search.GET(new Request('http://app.invalid/api/venues/search?lat=3.15&lng=101.7&q='))).status, 400);
  const found = await search.GET(new Request('http://app.invalid/api/venues/search?lat=3.15&lng=101.7&q=spill'));
  assert.equal(found.status, 200);
  assert.deepEqual(await found.json(), {venues: [result]});
  const none = await search.GET(new Request('http://app.invalid/api/venues/search?lat=3.15&lng=101.7&q=none'));
  assert.deepEqual(await none.json(), {venues: []});
});

function venueRoute({user = {id: uuid(1)}, rpc = async name => name === 'meal_venue' ? ({data: [{place_id: null, has_location: false}], error: null}) : ({data: null, error: null}), upsert = null, adminRpc = async () => ({error: null})} = {}) {
  const calls = [];
  const upsertVenue = upsert ?? (async venue => { calls.push(['upsertPickedVenue', venue]); return 'ok'; });
  const route = loadRoute('src/app/api/posts/[id]/venue/route.ts', {
    '@/lib/supabase/server': {createClient: async () => ({auth: {getUser: async () => ({data: {user}})}, rpc: async (name, args) => { calls.push([name, args]); return rpc(name, args); }})},
    '@/lib/supabase/admin': {createAdminClient: () => ({rpc: async (name, args) => { calls.push([name, args]); return adminRpc(name, args); }})},
    '@/lib/posts/items': {isUuid: value => /^[0-9a-f-]{36}$/.test(value)},
    '@/lib/auth/redirect-origin': {authRedirectOrigin: origin => origin === 'http://app.invalid'},
    '@/lib/venues/attach': {upsertPickedVenue: upsertVenue},
    '@/lib/venues/validation': validation,
    '@/lib/venues/rate-limit': {venueLookupAllowed: () => true},
  });
  return {route, calls};
}
const post = (body) => new Request('http://app.invalid/api/posts/' + uuid(1) + '/venue', {method: 'POST', headers: {'Content-Type': 'application/json', origin: 'http://app.invalid'}, body: JSON.stringify(body)});
const params = {params: Promise.resolve({id: uuid(1)})};

test('meal venue route: owner-only GET, move/unlink/area with validated venue, CSRF refused', async () => {
  const row = {place_id: 'gers-1', name: 'Spillstone Coffee', category: 'coffee_shop', address: '12 Jalan A', distance_m: 42.5, lat: 3.15, lng: 101.7, has_location: true};
  const get = venueRoute({rpc: async name => { assert.equal(name, 'meal_venue'); return {data: [row], error: null}; }});
  const got = await get.route.GET(new Request('http://app.invalid/api/posts/' + uuid(1) + '/venue'), params);
  assert.equal(got.status, 200);
  assert.deepEqual(await got.json(), row);
  const anon = venueRoute({user: null});
  assert.equal((await anon.route.GET(new Request('http://app.invalid/api/posts/' + uuid(1) + '/venue'), params)).status, 401);
  assert.equal((await anon.route.POST(post({action: 'unlink'}), params)).status, 401);

  const cross = venueRoute();
  const csrf = await cross.route.POST(new Request('http://app.invalid/api/posts/' + uuid(1) + '/venue', {method: 'POST', headers: {'Content-Type': 'application/json', origin: 'https://evil.invalid'}, body: JSON.stringify({action: 'unlink'})}), params);
  assert.equal(csrf.status, 403);

  const move = venueRoute();
  assert.equal((await move.route.POST(post({action: 'move', venue: {...venue, confidence: 0.5}}), params)).status, 400, 'low-confidence venue refused');
  assert.equal((await move.route.POST(post({action: 'move', venue}), params)).status, 200);
  assert.deepEqual(move.calls.map(call => call[0]), ['meal_venue', 'upsertPickedVenue', 'move_meal_to_venue']);
  const moveCall = move.calls.find(call => call[0] === 'move_meal_to_venue')[1];
  assert.equal(moveCall.p_venue, 'gers-1');
  assert.equal(moveCall.p_from_lat, undefined);
  const from = venueRoute();
  assert.equal((await from.route.POST(post({action: 'move', venue, from_lat: 3.151, from_lng: 101.701}), params)).status, 200);
  const fromCall = from.calls.find(call => call[0] === 'move_meal_to_venue')[1];
  assert.equal(fromCall.p_from_lat, 3.151);
  assert.equal(fromCall.p_from_lng, 101.701);

  const unlink = venueRoute();
  assert.equal((await unlink.route.POST(post({action: 'unlink'}), params)).status, 200);
  assert.deepEqual(unlink.calls.map(call => call[0]), ['unlink_meal_venue']);

  const area = venueRoute({rpc: async name => { if (name === 'meal_venue') return {data: [{place_id: null, has_location: true}], error: null}; assert.equal(name, 'move_area_meals_to_venue'); return {data: 2, error: null}; }});
  const areaRes = await area.route.POST(post({action: 'area', area: '35.6:139.7', venue}), params);
  assert.equal(areaRes.status, 200);
  assert.deepEqual(await areaRes.json(), {ok: true, moved: 2});
  const notFound = venueRoute({upsert: async () => 'not_found'});
  assert.equal((await notFound.route.POST(post({action: 'move', venue}), params)).status, 400);
  const unavailable = venueRoute({upsert: async () => 'unavailable'});
  assert.equal((await unavailable.route.POST(post({action: 'move', venue}), params)).status, 503);
  const notOwner = venueRoute({rpc: async name => name === 'meal_venue' ? {data: [], error: null} : {data: null, error: null}});
  assert.equal((await notOwner.route.POST(post({action: 'move', venue}), params)).status, 404);
  assert.equal((await area.route.POST(post({action: 'area', area: '', venue}), params)).status, 400);
  assert.equal((await area.route.POST(post({action: 'other'}), params)).status, 400);
});
