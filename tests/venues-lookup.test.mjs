// #1592 / #1225 Step B: geohash tiles, nearby venue lookup and name search.
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, mkdirSync, writeFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join, dirname} from 'node:path';
import {gzipSync} from 'node:zlib';
import {encodeGeohash, geohashBounds, neighbourTiles} from '../src/lib/venues/geohash.ts';
import {createLocalVenueStore} from '../src/lib/venues/local-store.ts';
import {nearbyVenues, searchVenues, venueDistanceM, manifestKey, tileKey} from '../src/lib/venues/lookup.ts';
import {VENUE_CONFIDENCE_MIN, VENUE_RADIUS_M} from '../src/lib/venues/types.ts';

const RELEASE = '2026-12-16.0';
const base = {lat: 35.6595, lng: 139.7005}; // Shibuya

function storeWith(records, manifestOverrides = {}) {
  const root = mkdtempSync(join(tmpdir(), 'mfa-venues-'));
  const manifest = {release: RELEASE, imported_at: '2026-12-23T00:00:00Z', confidence_min: VENUE_CONFIDENCE_MIN, tile_precision: 5, count: records.length, countries: ['JP'], sources: ['meta'], licence: 'CDLA-Permissive-2.0 + Apache-2.0', filtered_notice: 'Filtered to food places at confidence >= 0.7.', ...manifestOverrides};
  const put = (key, value) => {
    const file = join(root, key);
    mkdirSync(dirname(file), {recursive: true});
    writeFileSync(file, key.endsWith('.gz') ? gzipSync(JSON.stringify(value)) : JSON.stringify(value));
  };
  put(manifestKey(), manifest);
  const tiles = new Map();
  for (const record of records) {
    const tile = encodeGeohash(record.lat, record.lng, 5);
    if (!tiles.has(tile)) tiles.set(tile, []);
    tiles.get(tile).push(record);
  }
  for (const [tile, rows] of tiles) put(tileKey(RELEASE, tile), rows);
  return {store: createLocalVenueStore(root), root, cleanup: () => rmSync(root, {recursive: true, force: true})};
}
const venue = (id, name, lat, lng, confidence = 0.9) => ({id, name, category: 'cafe', address: `${name} street`, lat, lng, confidence, source: 'meta'});

test('geohash precision 5 tiles and the 3x3 neighbourhood cover a point and its edges', () => {
  assert.equal(encodeGeohash(57.64911, 10.40744, 11), 'u4pruydqqvj');
  assert.equal(encodeGeohash(57.64911, 10.40744, 5), 'u4pru');
  const bounds = geohashBounds(encodeGeohash(base.lat, base.lng, 5));
  assert.ok(bounds.latMin <= base.lat && base.lat <= bounds.latMax);
  assert.ok(bounds.lngMin <= base.lng && base.lng <= bounds.lngMax);
  const tiles = neighbourTiles(base.lat, base.lng, 5);
  assert.equal(tiles.length, 9);
  assert.ok(tiles.includes(encodeGeohash(base.lat, base.lng, 5)));
  // A point on a tile boundary still gets its own tile plus all eight neighbours.
  const edge = neighbourTiles(bounds.latMin + 1e-7, bounds.lngMin + 1e-7, 5);
  assert.ok(edge.includes(encodeGeohash(base.lat, base.lng, 5)));
});

test('nearby lookup returns 150 m at confidence >= 0.7, nearest 50, and none in open water', async () => {
  const near = venue('a', 'Spillstone Coffee', base.lat + 0.0005, base.lng, 0.92); // ~55 m north
  const edge = venue('b', 'Edge Cafe', base.lat + 0.00134, base.lng, 0.71); // ~149 m north
  const far = venue('c', 'Far Cafe', base.lat + 0.0015, base.lng, 0.99); // ~167 m north
  const low = venue('d', 'Low Confidence Cafe', base.lat + 0.0001, base.lng, 0.69);
  const {store, cleanup} = storeWith([near, edge, far, low]);
  try {
    assert.ok(Math.abs(venueDistanceM(base, edge) - 149) < 2);
    assert.ok(Math.abs(venueDistanceM(base, far) - 167) < 2);
    const result = await nearbyVenues(store, base);
    assert.equal(result.ok, true);
    assert.deepEqual(result.venues.map(row => row.id), ['a', 'b']);
    assert.equal(result.venues[0].name, 'Spillstone Coffee');
    assert.ok(result.venues[0].distance_m >= 50 && result.venues[0].distance_m <= 60);
    assert.equal(result.venues[0].confidence, 0.92);
    const ocean = await nearbyVenues(store, {lat: 0, lng: -140});
    assert.deepEqual(ocean, {ok: true, venues: []});
    assert.deepEqual(await nearbyVenues(store, {lat: 200, lng: 0}), {ok: false, reason: 'invalid_point'});
  } finally { cleanup(); }
});

test('dense area cap is 50 nearest and search by name matches case and accents', async () => {
  const records = [];
  for (let i = 0; i < 60; i++) records.push(venue(`id-${String(i).padStart(2, '0')}`, `Cafe ${i}`, base.lat + (i + 1) * 0.00001, base.lng, 0.8));
  records.push(venue('bob', "Bob's Burgers", base.lat, base.lng + 0.0004, 0.95));
  records.push(venue('zeus', 'ZEUS Coffee', base.lat - 0.0004, base.lng, 0.79));
  records.push(venue('cafe-acc', 'Café Déjà', base.lat + 0.0002, base.lng, 0.88));
  const {store, cleanup} = storeWith(records);
  try {
    const nearby = await nearbyVenues(store, base);
    assert.equal(nearby.ok, true);
    assert.equal(nearby.venues.length, 50);
    assert.equal(nearby.venues[0].id, 'id-00');
    assert.ok(nearby.venues.every(row => row.distance_m <= VENUE_RADIUS_M));
    const search = await searchVenues(store, base, "bob's");
    assert.deepEqual(search.venues.map(row => row.id), ['bob']);
    const zeus = await searchVenues(store, base, 'zeus coffee');
    assert.deepEqual(zeus.venues.map(row => row.id), ['zeus']);
    const accent = await searchVenues(store, base, 'cafe deja');
    assert.deepEqual(accent.venues.map(row => row.id), ['cafe-acc']);
    assert.deepEqual(await searchVenues(store, base, 'nothing matches'), {ok: true, venues: []});
    assert.deepEqual(await searchVenues(store, base, '  '), {ok: false, reason: 'invalid_query'});
  } finally { cleanup(); }
});

test('missing manifest or unreadable store reports unavailable, not an empty list', async () => {
  const root = mkdtempSync(join(tmpdir(), 'mfa-venues-empty-'));
  try {
    const store = createLocalVenueStore(root);
    assert.deepEqual(await nearbyVenues(store, base), {ok: false, reason: 'unavailable'});
    assert.deepEqual(await searchVenues(store, base, 'cafe'), {ok: false, reason: 'unavailable'});
    const broken = {getJson: async () => { throw Error('r2 down'); }};
    assert.deepEqual(await nearbyVenues(broken, base), {ok: false, reason: 'unavailable'});
  } finally { rmSync(root, {recursive: true, force: true}); }
});
