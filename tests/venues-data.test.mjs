// #1592: venue validation, refresh (keeps ids, marks closed), owner-table refusals.
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, mkdirSync, writeFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join, dirname} from 'node:path';
import {gzipSync} from 'node:zlib';
import {encodeGeohash} from '../src/lib/venues/geohash.ts';
import {createLocalVenueStore} from '../src/lib/venues/local-store.ts';
import {manifestKey, tileKey} from '../src/lib/venues/lookup.ts';
import {refreshVenues} from '../src/lib/venues/refresh.ts';
import {readPickedVenue} from '../src/lib/venues/attach.ts';
import {validVenueInput, normaliseVenueInput, mealVenueFromRow} from '../src/lib/venues/validation.ts';
import {OWNER_TABLES, REFUSED_COLUMNS, REFUSED_TABLES} from '../src/lib/agents/owner-tables.ts';
import {readFileSync} from 'node:fs';

const RELEASE = '2026-12-16.0';
const venue = (id, name, lat, lng, confidence = 0.9) => ({id, name, category: 'cafe', address: `${name} street`, lat, lng, confidence, source: 'meta'});

test('venue input validation accepts only real Overture-shaped records at confidence >= 0.7', () => {
  const good = venue('gers-1', 'Spillstone Coffee', 3.15, 101.7);
  assert.equal(validVenueInput(good), true);
  assert.equal(validVenueInput({...good, confidence: 0.69}), false);
  assert.equal(validVenueInput({...good, confidence: 1.01}), false);
  assert.equal(validVenueInput({...good, name: '  '}), false);
  assert.equal(validVenueInput({...good, lat: 91}), false);
  assert.equal(validVenueInput({...good, lng: 181}), false);
  assert.equal(validVenueInput({...good, id: ''}), false);
  assert.equal(validVenueInput(null), false);
  assert.deepEqual(normaliseVenueInput({...good, name: '  Spillstone Coffee ', category: '  ', address: undefined, source: undefined}), {...good, name: 'Spillstone Coffee', category: null, address: null, source: null});
  assert.deepEqual(mealVenueFromRow({place_id: 'g1', name: 'Cafe', category: 'cafe', address: 'x', distance_m: 120, lat: 3.15, lng: 101.7, has_location: true}), {place_id: 'g1', name: 'Cafe', category: 'cafe', address: 'x', distance_m: 120, lat: 3.15, lng: 101.7, has_location: true});
  assert.deepEqual(mealVenueFromRow({place_id: null, has_location: false}), {place_id: null, name: null, category: null, address: null, distance_m: null, lat: null, lng: null, has_location: false});
});

test('capture sends the picked venue with the post at the top level and clears it when location is off', () => {
  const create = readFileSync(new URL('../src/lib/posts/create.ts', import.meta.url), 'utf8');
  assert.match(create, /\{\s*operation_id: pending\.id,[^}]*\.\.\.options/);
  const route = readFileSync(new URL('../src/app/api/posts/route.ts', import.meta.url), 'utf8');
  assert.match(route, /const venue = body\.venue \?\? null/);
  assert.match(route, /if \(venue !== null && \(user\.is_anonymous === true \|\| location === null \|\| !validVenueInput\(venue\)\)\)/);
  assert.match(route, /update\(\{ venue \}\)/);
  const capture = readFileSync(new URL('../src/components/CaptureSheet.tsx', import.meta.url), 'utf8');
  assert.match(capture, /const effectiveVenue=locationEnabled&&location\?venue:null/);
  assert.match(capture, /venue:effectiveVenue/);
  assert.match(capture, /currentPlaceId=\{venue\?\.id\?\?null\}/);
});

test('owner MCP refuses the venues table and place columns', () => {
  assert.ok(REFUSED_TABLES.includes('venues'));
  assert.ok(REFUSED_COLUMNS.includes('post_locations.place_id'));
  assert.ok(REFUSED_COLUMNS.includes('post_locations.place_distance_m'));
  assert.ok(REFUSED_COLUMNS.includes('post_locations.owner_lat'));
  assert.ok(REFUSED_COLUMNS.includes('post_locations.owner_lng'));
  assert.ok(REFUSED_COLUMNS.includes('post_locations.owner_accuracy_m'));
  const postLocations = OWNER_TABLES.find(entry => entry.table === 'post_locations');
  assert.ok(postLocations && !postLocations.columns.includes('place_id') && !postLocations.columns.includes('place_distance_m'));
  assert.ok(!OWNER_TABLES.some(entry => entry.table === 'venues'));
});

function fakeVenueDb(rows) {
  const state = {rows: rows.map(row => ({...row})), upserts: [], closedCalls: []};
  return {
    state,
    from() {
      let list = [...state.rows];
      const q = {
        select() { return q; },
        order(_column, options) { list.sort((a, b) => (options?.ascending === false ? b.id.localeCompare(a.id) : a.id.localeCompare(b.id))); return q; },
        async range(from, to) { return {data: list.slice(from, to + 1), error: null}; },
        async upsert(payload) { state.upserts.push(...payload); for (const row of payload) { const index = state.rows.findIndex(existing => existing.id === row.id); if (index >= 0) state.rows[index] = {...state.rows[index], ...row}; else state.rows.push(row); } return {error: null}; },
      };
      return q;
    },
    async rpc(name, args) {
      assert.equal(name, 'mark_closed_venues');
      state.closedCalls.push(...args.p_ids);
      return {data: args.p_ids.length, error: null};
    },
  };
}

test('a picked venue is read from the Overture store, not taken from the client', async () => {
  const root = mkdtempSync(join(tmpdir(), 'mfa-venues-pick-'));
  const put = (key, value) => { const file = join(root, key); mkdirSync(dirname(file), {recursive: true}); writeFileSync(file, key.endsWith('.gz') ? gzipSync(JSON.stringify(value)) : JSON.stringify(value)); };
  const real = venue('gers-real', 'Spillstone Coffee', 3.138369, 101.709734, 0.99);
  put(manifestKey(), {release: RELEASE, imported_at: '2026-12-23T00:00:00Z', confidence_min: 0.7, tile_precision: 5, count: 1, countries: ['MY'], sources: ['meta'], licence: 'x', filtered_notice: 'y'});
  put(tileKey(RELEASE, encodeGeohash(real.lat, real.lng, 5)), [real]);
  try {
    const store = createLocalVenueStore(root);
    const picked = await readPickedVenue(store, {id: 'gers-real', lat: real.lat, lng: real.lng});
    assert.ok(picked);
    assert.equal(picked.release, RELEASE);
    assert.equal(picked.record.name, 'Spillstone Coffee');
    assert.equal(picked.record.lat, real.lat);
    assert.equal(await readPickedVenue(store, {id: 'invented', lat: real.lat, lng: real.lng}), null, 'an invented id is refused');
    assert.equal(await readPickedVenue(store, {id: 'gers-real', lat: 0, lng: 0}), null, 'a venue is only found at its real point');
    const lowRoot = mkdtempSync(join(tmpdir(), 'mfa-venues-low-'));
    const lowFile = join(lowRoot, manifestKey()); mkdirSync(dirname(lowFile), {recursive: true}); writeFileSync(lowFile, JSON.stringify({release: RELEASE, imported_at: 'x', confidence_min: 0.7, tile_precision: 5, count: 1, countries: ['MY'], sources: ['meta'], licence: 'x', filtered_notice: 'y'}));
    const lowVenue = {...real, confidence: 0.69};
    const lowTile = join(lowRoot, tileKey(RELEASE, encodeGeohash(real.lat, real.lng, 5))); mkdirSync(dirname(lowTile), {recursive: true}); writeFileSync(lowTile, gzipSync(JSON.stringify([lowVenue])));
    assert.equal(await readPickedVenue(createLocalVenueStore(lowRoot), {id: 'gers-real', lat: real.lat, lng: real.lng}), null, 'confidence below 0.7 is refused');
    rmSync(lowRoot, {recursive: true, force: true});
  } finally { rmSync(root, {recursive: true, force: true}); }
});

test('refresh keeps ids, updates present venues and marks absent ones closed instead of deleting', async () => {
  const root = mkdtempSync(join(tmpdir(), 'mfa-venues-refresh-'));
  const put = (key, value) => { const file = join(root, key); mkdirSync(dirname(file), {recursive: true}); writeFileSync(file, key.endsWith('.gz') ? gzipSync(JSON.stringify(value)) : JSON.stringify(value)); };
  const kept = venue('g-kept', 'Kept Cafe', 35.6595, 139.7005, 0.95);
  const moved = venue('g-moved', 'Moved Cafe', 35.6596, 139.7006, 0.88);
  const closed = venue('g-closed', 'Closed Cafe', 35.6597, 139.7007, 0.91);
  put(manifestKey(), {release: RELEASE, imported_at: '2026-12-23T00:00:00Z', confidence_min: 0.7, tile_precision: 5, count: 2, countries: ['JP'], sources: ['meta'], licence: 'x', filtered_notice: 'y'});
  const tile = encodeGeohash(kept.lat, kept.lng, 5);
  put(tileKey(RELEASE, tile), [kept, {...moved, name: 'Moved Cafe New Name', lat: 35.6596, lng: 139.7006}]);
  const db = fakeVenueDb([
    {id: 'g-kept', lat: kept.lat, lng: kept.lng},
    {id: 'g-moved', lat: 35.6596, lng: 139.7006},
    {id: 'g-closed', lat: closed.lat, lng: closed.lng},
  ]);
  try {
    const result = await refreshVenues(db, createLocalVenueStore(root));
    assert.deepEqual(result, {ok: true, release: RELEASE, checked: 3, updated: 2, closed: 1});
    assert.deepEqual(db.state.closedCalls, ['g-closed']);
    assert.equal(db.state.rows.find(row => row.id === 'g-moved').name, 'Moved Cafe New Name');
    assert.equal(db.state.rows.find(row => row.id === 'g-kept').release, RELEASE);
    assert.equal(db.state.rows.length, 3, 'no venue is deleted');
    const partialRoot = mkdtempSync(join(tmpdir(), 'mfa-venues-partial-'));
    const partialManifest = join(partialRoot, manifestKey()); mkdirSync(dirname(partialManifest), {recursive: true});
    writeFileSync(partialManifest, JSON.stringify({release: RELEASE, imported_at: 'x', confidence_min: 0.7, tile_precision: 5, count: 1, partial: true, countries: ['JP'], sources: ['meta'], licence: 'x', filtered_notice: 'y'}));
    assert.deepEqual(await refreshVenues(db, createLocalVenueStore(partialRoot)), {ok: false, reason: 'partial_manifest'});
    rmSync(partialRoot, {recursive: true, force: true});
    const missing = await refreshVenues(db, createLocalVenueStore(mkdtempSync(join(tmpdir(), 'mfa-venues-none-'))));
    assert.deepEqual(missing, {ok: false, reason: 'no_manifest'});
  } finally { rmSync(root, {recursive: true, force: true}); }
});
