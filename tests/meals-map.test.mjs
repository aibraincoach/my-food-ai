import {photoLimit,isPhotoLimitFull} from '../src/lib/posts/photo-limit.ts';
import assert from 'node:assert/strict';
import test from 'node:test';
import {existsSync, lstatSync, readdirSync, readFileSync} from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import {englishIntl} from './fixtures/english-intl.mjs';
import * as formats from '../src/i18n/format.ts';
import * as mapLib from '../src/lib/map/map.ts';
import * as cancellation from '../src/lib/cancellation.ts';
import * as nutrition from '../src/lib/nutrition/totals.ts';
import * as captureFailure from '../src/lib/posts/capture-failure.ts';

const source = path => ts.transpileModule(readFileSync(new URL('../' + path, import.meta.url), 'utf8'), {
  compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX},
}).outputText;
const jsx = (type, props) => ({type, props});
const turn = () => new Promise(resolve => setImmediate(resolve));
const en = JSON.parse(readFileSync(new URL('../messages/en.json', import.meta.url), 'utf8'));
const ja = JSON.parse(readFileSync(new URL('../messages/ja.json', import.meta.url), 'utf8'));

const uuid = n => `10000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

// ---------- shared map rules ----------
test('the area map cannot zoom past the 500 m area and the two-person rule is two', () => {
  assert.equal(mapLib.MAP_AREA_METERS, 500);
  assert.equal(mapLib.MAP_MIN_PEOPLE_PER_AREA, 2);
  assert.equal(mapLib.clampZoom(20, mapLib.MAP_MIN_ZOOM, mapLib.MAP_AREA_MAX_ZOOM), mapLib.MAP_AREA_MAX_ZOOM);
  assert.equal(mapLib.clampZoom(0, mapLib.MAP_MIN_ZOOM, mapLib.MAP_AREA_MAX_ZOOM), mapLib.MAP_MIN_ZOOM);
  for (const url of [mapLib.MAP_BASEMAP_WORLD_URL, mapLib.MAP_BASEMAP_DETAIL_URL, mapLib.MAP_GLYPHS_URL, mapLib.MAP_SPRITE_URL]) {
    assert.ok(url.startsWith('/'), 'map data stays on our own origin: ' + url);
    assert.ok(!/^https?:/.test(url));
  }
  assert.equal(mapLib.MAP_ATTRIBUTION, '© OpenStreetMap contributors');
  assert.equal(mapLib.MAP_PROTOMAPS_NAME, 'Protomaps');
  assert.equal(mapLib.MAP_ATTRIBUTION_URL, 'https://openstreetmap.org/copyright');
});

test('bounds are validated and cells group nearby points on the same 500 m grid', () => {
  assert.ok(mapLib.parseBounds('35.6,139.7,35.7,139.8'));
  assert.equal(mapLib.parseBounds('35.7,139.7,35.6,139.8'), null);
  assert.equal(mapLib.parseBounds('35.6,139.7,60,160'), null);
  assert.equal(mapLib.parseBounds('x'), null);
  const a = mapLib.areaCellId(35.6500, 139.7000);
  const b = mapLib.areaCellId(35.6501, 139.7001);
  const far = mapLib.areaCellId(35.67, 139.72);
  assert.equal(a, b);
  assert.notEqual(a, far);
  const bounds = mapLib.viewportBounds([35.65, 139.7], 14, 640, 440);
  assert.ok(bounds.minLat < 35.65 && bounds.maxLat > 35.65 && bounds.minLng < 139.7 && bounds.maxLng > 139.7);
  assert.equal(mapLib.latLngToWorld(0, 180, 0).x - mapLib.latLngToWorld(0, -180, 0).x, 512, 'projection matches MapLibre 512 px tiles at zoom 0');
  const one = mapLib.fitPlacesView([{lat: 35.65, lng: 139.7}]);
  assert.deepEqual(JSON.parse(JSON.stringify(one)), {center: [35.65, 139.7], zoom: 13});
  for (const places of [
    [{lat: 35.65, lng: 139.7}, {lat: 35.7, lng: 139.8}, {lat: 35.75, lng: 139.85}],
    [{lat: 35.65, lng: 139.7}, {lat: 15, lng: 0.1}],
    [{lat: -8, lng: 108}, {lat: 49, lng: -124}, {lat: 3, lng: 101}],
  ]) {
    const fitted = mapLib.fitPlacesView(places);
    assert.ok(fitted.zoom >= mapLib.MAP_FIT_MIN_ZOOM && fitted.zoom <= 13);
    const center = mapLib.latLngToWorld(fitted.center[0], fitted.center[1], fitted.zoom);
    // When the span needs less than the minimum zoom, pins sit near the edges of the full box.
    const padX = fitted.zoom === mapLib.MAP_FIT_MIN_ZOOM ? 0 : mapLib.MAP_FIT_PADDING;
    const padY = fitted.zoom === mapLib.MAP_FIT_MIN_ZOOM ? 0 : mapLib.MAP_FIT_PADDING;
    for (const place of places) {
      const point = mapLib.latLngToWorld(place.lat, place.lng, fitted.zoom);
      assert.ok(Math.abs(point.x - center.x) <= mapLib.MAP_VIEW_WIDTH / 2 - padX + 1, 'pin inside the fitted width');
      assert.ok(Math.abs(point.y - center.y) <= mapLib.MAP_VIEW_HEIGHT / 2 - padY + 1, 'pin inside the fitted height');
    }
  }
  const wide = mapLib.clampAreaBounds(mapLib.viewportBounds([20, 0], 2, 640, 440));
  assert.ok(wide.maxLat - wide.minLat <= 20 && wide.maxLng - wide.minLng <= 20, 'the area request stays within the 20-degree server bound');
  assert.ok(wide.minLat < 20 && wide.maxLat > 20 && wide.minLng < 0 && wide.maxLng > 0, 'the clamped window keeps the view centre');
  assert.ok(mapLib.parseBounds(mapLib.boundsQuery(wide)), 'the clamped bounds pass the server validator');
});

test('response schemas reject any meal latitude or longitude and malformed rows', () => {
  const meal = {id: uuid(1), caption: 'Ramen', eaten_at: '2026-12-17T00:00:00Z', kcal: 500};
  const okOwn = {places: [{id: '1:2', lat: 35.65, lng: 139.7, count: 1, meals: [meal]}], noLocation: 5};
  assert.ok(mapLib.parseOwnMapResponse(okOwn));
  const leaked = {places: [{...okOwn.places[0], meals: [{...meal, latitude: 35.65001}]}], noLocation: 0};
  assert.equal(mapLib.parseOwnMapResponse(leaked), null, 'a meal latitude must never pass');
  const leaked2 = {places: [{...okOwn.places[0], meals: [{...meal, longitude: 139.70001}]}], noLocation: 0};
  assert.equal(mapLib.parseOwnMapResponse(leaked2), null, 'a meal longitude must never pass');
  const rows = [{area_id: '1:2', center_lat: 35.65, center_lng: 139.7, meal_count: 2, meal_ids: [uuid(1), uuid(2)]}];
  assert.ok(mapLib.parseAreaRows(rows));
  assert.equal(mapLib.parseAreaRows([{...rows[0], lat: 35.65}]), null, 'extra coordinate fields are rejected');
  assert.ok(mapLib.parseAreaRows([{...rows[0], meal_count: 1, meal_ids: [uuid(1)]}]), 'single-person rows are filtered by the server route');
  assert.equal(mapLib.parseAreaRows([{...rows[0], meal_count: 0, meal_ids: []}]), null, 'empty rows are invalid');
  const area = {id: '1:2', lat: 35.65, lng: 139.7, count: 1, meals: [{id: uuid(1), handle: 'a', avatar_url: null, eaten_at: '2026-12-17T00:00:00Z', caption: 'x', photos: [], items: []}]};
  assert.ok(mapLib.parseAreaMapResponse({areas: [area], viewerHasLocation: false}));
  const badArea = {areas: [{...area, meals: [{...area.meals[0], meal_lat: 35.65001}]}], viewerHasLocation: false};
  assert.equal(mapLib.parseAreaMapResponse(badArea), null);
});

// ---------- API routes ----------
function loadRoute(path, deps) {
  const exports = {};
  vm.runInNewContext(source(path), {exports, Response, URL, AbortController, console, require(name) {
    if (name in deps) return deps[name];
    throw Error('Unexpected import ' + name);
  }});
  return exports;
}

test('own map API refuses signed-out, anonymous, share-link and agent-token callers; never returns meal coordinates', async () => {
  const ownData = {places: [{id: '1:2', lat: 35.65, lng: 139.7, count: 1, meals: [{id: uuid(1), caption: 'Ramen', eaten_at: '2026-12-17T00:00:00Z', kcal: 500}]}], noLocation: 5};
  for (const user of [null, {id: uuid(9), is_anonymous: true}]) {
    const route = loadRoute('src/app/api/map/mine/route.ts', {
      '@/lib/supabase/server': {createClient: async () => ({auth: {getUser: async () => ({data: {user}})}, rpc: async () => { throw Error('must not read'); }})},
      '@/lib/cancellation': cancellation, '@/lib/map/map': mapLib,
    });
    const response = await route.GET(new Request('http://app.invalid/api/map/mine', {headers: {authorization: 'Bearer mfa_read_' + 'a'.repeat(32)}}));
    assert.equal(response.status, 401);
  }
  const route = loadRoute('src/app/api/map/mine/route.ts', {
    '@/lib/supabase/server': {createClient: async () => ({auth: {getUser: async () => ({data: {user: {id: uuid(1)}}})}, rpc: async name => { assert.equal(name, 'map_my_places'); return {data: ownData, error: null}; }})},
    '@/lib/cancellation': cancellation, '@/lib/map/map': mapLib,
  });
  const response = await route.GET(new Request('http://app.invalid/api/map/mine'));
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.noLocation, 5);
  assert.deepEqual(mapLib.parseOwnMapResponse(body), body, 'the client reader accepts the route own answer');
  assert.deepEqual(Object.keys(body.places[0].meals[0]).sort(), ['caption', 'eatenAt', 'id', 'kcal']);
  assert.ok(!('lat' in body.places[0].meals[0]) && !('lng' in body.places[0].meals[0]));
  assert.match(response.headers.get('cache-control'), /no-store/);
});

test('area map API drops a one-person area, keeps a two-person area, and returns no meal coordinates', async () => {
  const cards = [
    {id: uuid(1), handle: 'mika', avatar_url: null, eaten_at: '2026-12-17T02:00:00Z', caption: 'Ramen', visibility: 'everyone', photos: [{url: '/p/a.webp', width: 1, height: 1, not_eaten: false}], items: []},
    {id: uuid(2), handle: 'leo', avatar_url: null, eaten_at: '2026-12-17T01:00:00Z', caption: 'Rice', visibility: 'everyone', photos: [{url: '/p/b.webp', width: 1, height: 1, not_eaten: false}], items: []},
    {id: uuid(3), handle: 'mika', avatar_url: null, eaten_at: '2026-12-17T03:00:00Z', caption: 'Solo', visibility: 'everyone', photos: [], items: []},
  ];
  const rows = [
    {area_id: '1:2', center_lat: 35.65, center_lng: 139.7, meal_count: 2, meal_ids: [uuid(1), uuid(2)]},
    {area_id: '3:4', center_lat: 35.7, center_lng: 139.8, meal_count: 1, meal_ids: [uuid(3)]},
  ];
  let rpcArgs;
  const db = {
    auth: {getUser: async () => ({data: {user: null}})},
    rpc: async (name, args) => { assert.equal(name, 'map_public_areas'); rpcArgs = args; return {data: rows, error: null}; },
  };
  const route = loadRoute('src/app/api/map/areas/route.ts', {
    '@/lib/supabase/server': {createClient: async () => db},
    '@/lib/cancellation': cancellation, '@/lib/map/map': mapLib,
    '@/lib/social/public-read': {readPublicMeals: async (_db, ids) => cards.filter(card => ids.includes(card.id))},
  });
  const response = await route.GET(new Request('http://app.invalid/api/map/areas?bbox=35.5,139.6,35.8,139.9'));
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.deepEqual(JSON.parse(JSON.stringify(rpcArgs)), {p_min_lat: 35.5, p_min_lng: 139.6, p_max_lat: 35.8, p_max_lng: 139.9});
  assert.equal(body.areas.length, 1);
  assert.equal(body.areas[0].id, '1:2');
  assert.equal(body.areas[0].count, 2);
  assert.deepEqual(body.areas[0].meals.map(meal => meal.id), [uuid(1), uuid(2)]);
  const serialized = JSON.stringify(body);
  assert.ok(!serialized.includes('"lat"') || !serialized.includes('"meals":[{"id":"' + uuid(1) + '","lat"'));
  for (const meal of body.areas[0].meals) {
    assert.ok(!('lat' in meal) && !('lng' in meal) && !('latitude' in meal) && !('longitude' in meal));
  }
  assert.equal(body.viewerHasLocation, false);

  const onePerson = await (async () => {
    const onlyOne = [{...rows[0], meal_ids: [uuid(1), uuid(1)]}, {area_id: '5:6', center_lat: 35.6, center_lng: 139.6, meal_count: 2, meal_ids: [uuid(1), uuid(3)]}];
    const route2 = loadRoute('src/app/api/map/areas/route.ts', {
      '@/lib/supabase/server': {createClient: async () => ({auth: {getUser: async () => ({data: {user: null}})}, rpc: async () => ({data: onlyOne, error: null})})},
      '@/lib/cancellation': cancellation, '@/lib/map/map': mapLib,
      '@/lib/social/public-read': {readPublicMeals: async () => cards},
    });
    return route2.GET(new Request('http://app.invalid/api/map/areas?bbox=35.5,139.6,35.8,139.9'));
  })();
  assert.equal(onePerson.status, 200);
  const oneBody = await onePerson.json();
  assert.equal(oneBody.areas.length, 0, 'one poster is not an area at the response boundary either');
  const bad = await route.GET(new Request('http://app.invalid/api/map/areas?bbox=35.8,139.6,35.5,139.9'));
  assert.equal(bad.status, 400);
});

test('no map source references an outside map host or offers Save this place', () => {
  const files = [
    'src/lib/map/map.ts', 'src/components/map/MealMap.tsx', 'src/components/map/OwnMealMap.tsx',
    'src/components/map/DiscoverMap.tsx', 'src/components/map/MealMapControl.tsx',
    'src/app/api/map/mine/route.ts', 'src/app/api/map/areas/route.ts',
    'src/app/api/map/basemap/[layer]/route.ts', 'src/lib/map/basemap.ts',
  ];
  for (const file of files) {
    let text = readFileSync(new URL('../' + file, import.meta.url), 'utf8');
    // The two credit links are anchors, never fetched.
    if (file === 'src/lib/map/map.ts') text = text.split('https://openstreetmap.org/copyright').join('').split('https://protomaps.com').join('');
    if (file === 'src/lib/map/basemap.ts') text = text.replace(/https:\/\/\$\{account\}(?:\.eu)?\.r2\.cloudflarestorage\.com/g, '');
    assert.ok(!/https?:\/\//.test(text), file + ' must not contact an outside host');
    if (file !== 'src/components/map/OwnMealMap.tsx') {
      assert.ok(!/Save this place/i.test(text), file + ' must not build the own-map #1592 save flow');
    }
    assert.ok(!/protomaps\.github|tile\.openstreetmap|mapbox:\/\/|unpkg\.com|jsdelivr/i.test(text), file + ' must not name an outside map service');
  }
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  for (const dep of ['maplibre-gl', 'pmtiles', '@protomaps/basemaps']) assert.ok(pkg.dependencies?.[dep], dep + ' is a local dependency');
  for (const asset of ['public/map/fonts/OFL.txt', 'public/map/sprites/LICENSE.md', 'public/map/sprites/light.json', 'public/map/sprites/light.png', 'public/map/fonts/Noto Sans Regular/0-255.pbf', 'public/map/vendor/maplibre-gl.mjs', 'public/map/vendor/maplibre-gl-worker.mjs', 'public/map/vendor/load.mjs', 'public/map/vendor/pmtiles.js', 'public/map/vendor/basemaps.mjs', 'public/map/vendor/maplibre-gl-LICENSE.txt', 'public/map/vendor/pmtiles-LICENSE.txt', 'public/map/vendor/basemaps-LICENSE.txt']) {
    assert.ok(readFileSync(new URL('../' + asset, import.meta.url)).length > 0, asset + ' is copied into our own files');
  }
  assert.equal(existsSync(new URL('../public/map/vendor/maplibre-gl.css', import.meta.url)), false, 'one CSS source only: the package import, not a copied stylesheet');
  // Fonts are regular files: a deploy cannot serve symlink target text.
  const symlinks = [];
  const walk = dir => { for (const entry of readdirSync(dir, {withFileTypes: true})) { const full = dir + '/' + entry.name; if (lstatSync(full).isSymbolicLink()) symlinks.push(full); else if (entry.isDirectory()) walk(full); } };
  walk(new URL('../public/map/fonts', import.meta.url).pathname.replace(/\/$/, ''));
  assert.deepEqual(symlinks, [], 'no symlinked font files');
  const loader = readFileSync(new URL('../public/map/vendor/load.mjs', import.meta.url), 'utf8');
  assert.ok(loader.includes("import * as maplibre from '/map/vendor/maplibre-gl.mjs'") && loader.includes("import * as basemaps from '/map/vendor/basemaps.mjs'".replace('* as','* as')), 'load.mjs imports the vendor modules');
  assert.ok(!readFileSync(new URL('../src/components/map/MealMap.tsx', import.meta.url), 'utf8').includes('/api/map/tiles'), 'the per-tile picture route is gone');
  const mealMapSource = readFileSync(new URL('../src/components/map/MealMap.tsx', import.meta.url), 'utf8');
  assert.match(mealMapSource, /await loadEngine\(\)[\s\S]*const current = propsRef\.current;[\s\S]*center: \[current\.center\[1\], current\.center\[0\]\]/, 'the map opens at the latest center/zoom even when the parent updated it while the engine loaded');
  assert.ok(!/moduleScript\.textContent/.test(mealMapSource), 'no inline module script (CSP-safe loader file)');
  assert.match(mealMapSource, /moduleScript\.src = '\/map\/vendor\/load\.mjs'/);
  assert.match(mealMapSource, /setLimitHit\(map\.getZoom\(\) >= propsRef\.current\.maxZoom - 0\.001\)/, 'the zoom-limit banner clears when zoom drops below the cap');
  assert.match(mealMapSource, /filter\(layer => !\(source === 'detail' && layer\.type === 'background'\)\)/, 'the detail set drops its opaque background so the overzoomed world basemap shows where detail tiles are absent');
  assert.match(mealMapSource, /layers: \[\.\.\.layersFor\('world'\), \.\.\.layersFor\('detail'\)\]/, 'world layers stay beneath the detail layers');
  assert.ok(!readFileSync(new URL('../src/components/map/MealMap.tsx', import.meta.url), 'utf8').includes('Save this place'), 'shared MealMap stays free of #1592 save copy');
  assert.ok(!readFileSync(new URL('../src/components/map/DiscoverMap.tsx', import.meta.url), 'utf8').includes('Save this place'), 'area map stays free of #1592 save copy');
});

function loadBasemapModule() {
  const exports = {};
  vm.runInNewContext(source('src/lib/map/basemap.ts'), {exports, process: {env: {}}, URL, console, require(name) {
    if (name === 'server-only') return {};
    if (name === 'node:fs') return {};
    if (name === 'node:stream') return {Readable: {toWeb: value => value}};
    if (name === 'node:path') return {default: {join: (...parts) => parts.join('/'), isAbsolute: value => value.startsWith('/')}};
    if (name === '@aws-sdk/client-s3') return {GetObjectCommand: class {}, HeadObjectCommand: class {}, S3Client: class {}};
    if (name === '@/lib/cancellation') return cancellation;
    throw Error('Unexpected basemap import ' + name);
  }});
  return exports;
}

test('the basemap byte-range parser accepts one range and rejects malformed or out-of-bounds ones', () => {
  const basemap = loadBasemapModule();
  assert.equal(basemap.parseRange(null, 1000), null);
  const range = value => JSON.parse(JSON.stringify(value));
  assert.deepEqual(range(basemap.parseRange('bytes=0-99', 1000)), {start: 0, end: 99});
  assert.deepEqual(range(basemap.parseRange('bytes=100-', 1000)), {start: 100, end: 999});
  assert.deepEqual(range(basemap.parseRange('bytes=-50', 1000)), {start: 950, end: 999});
  assert.deepEqual(range(basemap.parseRange('bytes=0-9999', 1000)), {start: 0, end: 999});
  for (const bad of ['bytes=1000-', 'bytes=5-2', 'bytes=0-1,3-4', 'bytes=-0', 'bytes=abc', 'items=0-1', 'bytes=-']) {
    assert.equal(basemap.parseRange(bad, 1000), 'invalid', bad + ' must be rejected');
  }
  assert.equal(basemap.parseRange('bytes=0-1', 0), 'invalid');
});

test('the basemap address passes one byte range through to our storage and answers 206/200/416/404', async () => {
  const bytes = new TextEncoder().encode('0123456789');
  const object = {key: 'world-z6-20261217.pmtiles', size: bytes.length};
  const calls = [];
  const basemap = {
    parseBasemapLayer: value => value === 'world' || value === 'detail' ? value : null,
    basemapObject: async () => object,
    parseRange: (header, _size) => {
      if (header === null) return null;
      if (header === 'bytes=2-5') return {start: 2, end: 5};
      return 'invalid';
    },
    readBasemapRange: async (layer, range, resolved) => {
      calls.push({layer, range, resolved});
      const slice = range ? bytes.slice(range.start, range.end + 1) : bytes;
      return {object: resolved ?? object, body: new Blob([slice]).stream()};
    },
  };
  const route = loadRoute('src/app/api/map/basemap/[layer]/route.ts', {'@/lib/map/basemap': basemap});
  const partial = await route.GET(new Request('http://app.invalid/api/map/basemap/world', {headers: {range: 'bytes=2-5'}}), {params: Promise.resolve({layer: 'world'})});
  assert.equal(partial.status, 206);
  assert.equal(partial.headers.get('content-range'), 'bytes 2-5/10');
  assert.equal(partial.headers.get('content-length'), '4');
  assert.equal(partial.headers.get('accept-ranges'), 'bytes');
  assert.equal(partial.headers.get('content-type'), 'application/octet-stream');
  assert.equal(await partial.text(), '2345');
  assert.deepEqual(calls.at(-1), {layer: 'world', range: {start: 2, end: 5}, resolved: object}, 'the resolved object is passed into the range read');
  const full = await route.GET(new Request('http://app.invalid/api/map/basemap/detail'), {params: Promise.resolve({layer: 'detail'})});
  assert.equal(full.status, 200);
  assert.equal(full.headers.get('content-length'), '10');
  assert.equal(await full.text(), '0123456789');
  assert.deepEqual(calls.at(-1), {layer: 'detail', range: null, resolved: object});
  const bad = await route.GET(new Request('http://app.invalid/api/map/basemap/world', {headers: {range: 'bytes=99-100'}}), {params: Promise.resolve({layer: 'world'})});
  assert.equal(bad.status, 416);
  assert.equal(bad.headers.get('content-range'), 'bytes */10');
  const unknown = await route.GET(new Request('http://app.invalid/api/map/basemap/other'), {params: Promise.resolve({layer: 'other'})});
  assert.equal(unknown.status, 404);
  const missing = loadRoute('src/app/api/map/basemap/[layer]/route.ts', {'@/lib/map/basemap': {...basemap, basemapObject: async () => null}});
  assert.equal((await missing.GET(new Request('http://app.invalid/api/map/basemap/world'), {params: Promise.resolve({layer: 'world'})})).status, 404);
  // HEAD returns the same headers with no body and never reads the object bytes.
  const beforeHead = calls.length;
  const head = await route.HEAD(new Request('http://app.invalid/api/map/basemap/world', {headers: {range: 'bytes=2-5'}}), {params: Promise.resolve({layer: 'world'})});
  assert.equal(head.status, 206);
  assert.equal(head.headers.get('content-length'), '4');
  assert.equal(head.headers.get('content-range'), 'bytes 2-5/10');
  assert.equal(head.headers.get('accept-ranges'), 'bytes');
  assert.equal(await head.text(), '', 'HEAD has no body');
  assert.equal(calls.length, beforeHead, 'HEAD does not GET the object');
  assert.equal((await route.HEAD(new Request('http://app.invalid/api/map/basemap/world'), {params: Promise.resolve({layer: 'world'})})).headers.get('content-length'), '10');
  assert.equal((await route.HEAD(new Request('http://app.invalid/api/map/basemap/other'), {params: Promise.resolve({layer: 'other'})})).status, 404);
});

function loadBasemapWithStorage(commands) {
  const exports = {};
  const env = {R2_ACCOUNT_ID: 'a'.repeat(32), R2_BUCKET: 'bucket', R2_ACCESS_KEY_ID: 'key', R2_SECRET_ACCESS_KEY: 'secret'};
  class HeadObjectCommand { constructor(input) { this.input = input; this.name = 'HeadObject'; } }
  class GetObjectCommand { constructor(input) { this.input = input; this.name = 'GetObject'; } }
  class S3Client {
    async send(command) {
      commands.push({name: command.name, key: command.input.Key, range: command.input.Range ?? null});
      if (command.name === 'HeadObject') return {ContentLength: 100};
      if (command.input.Key === 'map/manifest.json') return {Body: {transformToString: async () => JSON.stringify({world: 'world-z6-20261217.pmtiles', detail: 'detail-z14-20261217.pmtiles'})}};
      return {Body: {transformToWebStream: () => new Blob([new Uint8Array(10)]).stream()}};
    }
  }
  vm.runInNewContext(source('src/lib/map/basemap.ts'), {exports, process: {env}, URL, console, require(name) {
    if (name === 'server-only') return {};
    if (name === 'node:fs') return {createReadStream() { throw Error('r2 only'); }, existsSync: () => false, readFileSync() { throw Error('r2 only'); }, statSync() { throw Error('r2 only'); }};
    if (name === 'node:stream') return {Readable: {toWeb: value => value}};
    if (name === 'node:path') return {default: {join: (...parts) => parts.join('/'), isAbsolute: value => value.startsWith('/')}};
    if (name === '@aws-sdk/client-s3') return {GetObjectCommand, HeadObjectCommand, S3Client};
    if (name === '@/lib/cancellation') return cancellation;
    throw Error('Unexpected basemap import ' + name);
  }});
  return exports;
}

test('one basemap range request does one HEAD and one GET (no duplicate HEAD)', async () => {
  const commands = [];
  const basemap = loadBasemapWithStorage(commands);
  const route = loadRoute('src/app/api/map/basemap/[layer]/route.ts', {'@/lib/map/basemap': basemap});
  const first = await route.GET(new Request('http://app.invalid/api/map/basemap/world', {headers: {range: 'bytes=0-9'}}), {params: Promise.resolve({layer: 'world'})});
  assert.equal(first.status, 206);
  assert.equal(first.headers.get('content-range'), 'bytes 0-9/100');
  assert.equal(first.headers.get('content-length'), '10');
  assert.deepEqual(commands.map(c => c.name), ['GetObject', 'HeadObject', 'GetObject'], 'manifest once, then one HEAD and one GET');
  assert.equal(commands[0].key, 'map/manifest.json');
  assert.equal(commands[2].range, 'bytes=0-9');
  const second = await route.GET(new Request('http://app.invalid/api/map/basemap/world', {headers: {range: 'bytes=10-19'}}), {params: Promise.resolve({layer: 'world'})});
  assert.equal(second.status, 206);
  assert.deepEqual(commands.slice(3).map(c => c.name), ['HeadObject', 'GetObject'], 'each range request: one HEAD then one GET, no second HEAD');
  assert.equal(commands[4].range, 'bytes=10-19');
  const head = await route.HEAD(new Request('http://app.invalid/api/map/basemap/detail', {headers: {range: 'bytes=5-14'}}), {params: Promise.resolve({layer: 'detail'})});
  assert.equal(head.status, 206);
  assert.equal(head.headers.get('content-length'), '10');
  assert.equal(head.headers.get('content-range'), 'bytes 5-14/100');
  assert.equal(await head.text(), '', 'HEAD returns no body');
  assert.deepEqual(commands.slice(5).map(c => c.name), ['HeadObject'], 'HEAD resolves the object size without a GET');
});

test('post map switch API refuses signed-out and anonymous callers', async () => {
  const id = uuid(1);
  for (const user of [null, {id: uuid(9), is_anonymous: true}]) {
    const route = loadRoute('src/app/api/posts/[id]/map/route.ts', {
      '@/lib/supabase/server': {createClient: async () => ({auth: {getUser: async () => ({data: {user}})}, from() { throw Error('must not read'); }, rpc: async () => { throw Error('must not call'); }})},
      '@/lib/posts/items': {isUuid: () => true},
      '@/lib/auth/redirect-origin': {authRedirectOrigin: () => true},
    });
    assert.equal((await route.GET(new Request('http://app.invalid/api/posts/' + id + '/map'), {params: Promise.resolve({id})})).status, 401, 'GET refuses ' + JSON.stringify(user));
    assert.equal((await route.PATCH(new Request('http://app.invalid/api/posts/' + id + '/map', {method: 'PATCH', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({show_on_map: true})}), {params: Promise.resolve({id})})).status, 401, 'PATCH refuses ' + JSON.stringify(user));
  }
  const ownerRoute = loadRoute('src/app/api/posts/[id]/map/route.ts', {
    '@/lib/supabase/server': {createClient: async () => ({auth: {getUser: async () => ({data: {user: {id: uuid(1)}}})}, from: table => {
      const single = async () => ({data: table === 'posts' ? {id, show_on_map: true, visibility: 'everyone', status: 'ready'} : {post_id: id}, error: null});
      return {select: () => ({eq: () => ({eq: () => ({is: () => ({maybeSingle: single})}), maybeSingle: single})})};
    }, rpc: async () => ({data: true, error: null})})},
    '@/lib/posts/items': {isUuid: () => true},
    '@/lib/auth/redirect-origin': {authRedirectOrigin: () => true},
  });
  const ok = await ownerRoute.GET(new Request('http://app.invalid/api/posts/' + id + '/map'), {params: Promise.resolve({id})});
  assert.equal(ok.status, 200);
  const body = await ok.json();
  assert.equal(body.show_on_map, true);
  assert.equal(body.has_location, true);
});

// ---------- component harness ----------
function mountComponent(path, props, {fetch: fetchImpl = async () => { throw Error('unexpected fetch'); }, modules = {}, desktop = false} = {}) {
  const slots = [];
  let cursor = 0;
  const effects = [];
  const hooks = {
    useState(initial) { const i = cursor++; if (!(i in slots)) slots[i] = typeof initial === 'function' ? initial() : initial; return [slots[i], value => { slots[i] = typeof value === 'function' ? value(slots[i]) : value; }]; },
    useRef(initial) { const i = cursor++; return slots[i] ??= {current: initial}; },
    useCallback(fn) { cursor++; return fn; },
    useMemo(fn) { cursor++; return fn(); },
    useEffect(fn, deps) {
      const i = cursor++;
      const previous = slots[i];
      if (!previous || !deps || deps.length !== previous.deps.length || deps.some((value, j) => !Object.is(value, previous.deps[j]))) {
        slots[i] = {deps};
        effects.push(() => { previous?.cleanup?.(); const cleanup = fn(); slots[i].cleanup = typeof cleanup === 'function' ? cleanup : undefined; });
      }
    },
    useSyncExternalStore(_subscribe, snapshot, server) { cursor++; return server ? server() : snapshot(); },
  };
  const base = {
    react: hooks, 'react/jsx-runtime': {jsx, jsxs: jsx, Fragment: 'fragment'},
    'next-intl': englishIntl, 'next/link': {default: 'link'}, 'next/navigation': {useRouter: () => ({refresh() {}})},
    '@/i18n/format': formats, '@/lib/cancellation': cancellation, '@/lib/nutrition/totals': nutrition,
    '@/lib/ui/use-desktop': {useDesktop: () => desktop},
    '@/lib/posts/capture-failure': captureFailure,
    '@/lib/map/map': mapLib,
    '@/components/map/MealMap': {default: 'MealMap'},
    '@/components/ui/Sheet': {Sheet: 'Sheet'},
    '@/components/places/NamePlaceSheet': {default: 'NamePlaceSheet'},
    ...modules,
  };
  const exports = {};
  vm.runInNewContext(source(path), {exports, fetch: fetchImpl, Response, AbortController, console, CustomEvent: class {}, window: {dispatchEvent() {}}, require(name) {
    if (name in base) return base[name];
    throw Error('Unexpected import ' + name + ' in ' + path);
  }});
  const render = () => { cursor = 0; return exports.default(props); };
  const flush = async () => { for (let n = 0; n < 6; n++) { while (effects.length) effects.shift()(); await turn(); } return render(); };
  return {render, flush};
}
function nodes(tree) { if (!tree || typeof tree !== 'object') return []; if (Array.isArray(tree)) return tree.flatMap(nodes); return [tree, ...nodes(tree.props?.children)]; }
function text(tree) {
  if (tree == null || typeof tree === 'boolean') return '';
  if (Array.isArray(tree)) return tree.map(text).join(' ');
  if (typeof tree === 'object') return text(tree.props?.children);
  return String(tree);
}

test('Discover opens on the list; the Map button switches to the map and back to List', async () => {
  const hookSlots = [];
  let cursor = 0;
  const hooks = {
    useState(initial) { const i = cursor++; if (!(i in hookSlots)) hookSlots[i] = typeof initial === 'function' ? initial() : initial; return [hookSlots[i], value => { hookSlots[i] = typeof value === 'function' ? value(hookSlots[i]) : value; }]; },
    useRef(initial) { const i = cursor++; return hookSlots[i] ??= {current: initial}; },
    useCallback(fn) { cursor++; return fn; },
    useEffect() { cursor++; },
  };
  const exports = {};
  vm.runInNewContext(source('src/components/social/Discover.tsx'), {exports, fetch: async () => Response.json({items: [], next: null}), Response, require(name) {
    if (name === 'react') return hooks;
    if (name === 'react/jsx-runtime') return {jsx, jsxs: jsx, Fragment: 'fragment'};
    if (name === 'next-intl') return englishIntl;
    if (name === 'next/link') return {default: 'link'};
    if (name === '@/components/map/DiscoverMap') return {default: 'DiscoverMap'};
    if (name === '@/components/ui/Sheet') return {Sheet: 'Sheet'};
    if (name === '@/components/ui/Icon') return {Icon: 'Icon'};
    if (name === '@/components/ui/ActionButton') return {ActionButton: 'ActionButton'};
    if (name === '@/components/Avatar') return {default: 'Avatar'};
    if (name === '@/components/LocalTime') return {LocalTime: 'LocalTime'};
    if (name === '@/components/UndoToast') return {default: 'UndoToast'};
    if (name === './use-discover-follow') return {useDiscoverFollow: () => ({followRequests: new Map(), failure: 0, follow: async () => {}})};
    if (name === './MealReactions') return {default: 'MealReactions'};
    if (name === '@/lib/ui/use-desktop') return {useDesktop: () => false};
    if (name === '@/lib/auth/shared-return') return {withSharedReturn: path => path};
    if (name === '@/lib/cancellation') return {abortSignals: {scope: () => ({signal: new AbortController().signal, dispose() {}}), timeout: () => undefined}};
    if (name === '@/lib/nutrition/totals') return nutrition;
    if (name === '@/lib/social/follow-name') return {followNameKey: () => 'follow'};
    throw Error('Unexpected Discover import ' + name);
  }});
  const render = () => { cursor = 0; return exports.default({initialTab: 'meals', signedIn: true}); };
  let tree = render();
  let buttons = nodes(tree).filter(node => node.type === 'button' && typeof node.props.onClick === 'function');
  let mapButton = buttons.find(button => text(button) === en.map.mapButton);
  assert.ok(mapButton, 'the Map button sits in the Discover top bar');
  assert.equal(nodes(tree).some(node => node.type === 'DiscoverMap'), false, 'the map is off by default');
  mapButton.props.onClick();
  tree = render();
  assert.ok(nodes(tree).some(node => node.type === 'DiscoverMap'), 'tapping Map opens the area map');
  const listButton = nodes(tree).find(node => node.type === 'button' && text(node) === en.map.listButton);
  assert.ok(listButton, 'the button now reads List');
  listButton.props.onClick();
  tree = render();
  assert.equal(nodes(tree).some(node => node.type === 'DiscoverMap'), false);
  assert.ok(nodes(tree).some(node => node.type === 'button' && text(node) === en.map.mapButton));
});

test('own map: named and unnamed pins, save-this-place on clusters, newest-first meals', async () => {
  const own = {
    places: [{id: '1:2', lat: 35.65, lng: 139.7, count: 2, meals: [
      {id: uuid(1), caption: 'Miso ramen', eaten_at: '2026-12-17T12:00:00Z', kcal: 503},
      {id: uuid(2), caption: 'Salmon and rice', eaten_at: '2026-12-16T12:00:00Z', kcal: 540},
    ]}],
    noLocation: 5,
  };
  const named = {
    places: [{id: 'p-home', name: 'Home', lat: 35.65, lng: 139.7, count: 1, meals: [
      {id: uuid(3), caption: 'Toast', eaten_at: '2026-12-18T08:00:00Z', kcal: 220},
    ]}],
    noLocation: 0,
  };
  const map = mountComponent('src/components/map/OwnMealMap.tsx', {zone: 'UTC'}, {fetch: async url => { assert.equal(url, '/api/map/mine'); return Response.json(own); }});
  let tree = map.render();
  assert.ok(text(tree).includes(en.map.loading), 'loading state first');
  tree = await map.flush();
  const mapNode = nodes(tree).find(node => node.type === 'MealMap');
  assert.ok(mapNode, 'the map renders when places exist');
  assert.equal(mapNode.props.markers.length, 1);
  assert.equal(mapNode.props.markers[0].kind, 'unnamed', 'clusters without a saved name stay grey');
  assert.equal(mapNode.props.markers[0].count, 2);
  assert.ok(text(tree).includes(en.map.onlyYouSeeThisMap));
  assert.ok(text(tree).includes('5 meals have no location and aren’t on this map.'));
  // Tap the grey pin: the sheet lists meals newest first and offers Save this place (Round 78).
  mapNode.props.onMarker('1:2');
  tree = map.render();
  const place = nodes(tree).find(node => node.props && node.props['data-own-map-place']);
  assert.ok(place, 'tapping a pin opens the place sheet');
  const links = nodes(tree).filter(node => node.type === 'link');
  assert.deepEqual(links.map(link => link.props.href), [`/?post=${uuid(1)}`, `/?post=${uuid(2)}`]);
  assert.ok(text(tree).includes(en.map.saveThisPlace));

  const namedMap = mountComponent('src/components/map/OwnMealMap.tsx', {zone: 'UTC'}, {fetch: async () => Response.json(named)});
  namedMap.render();
  tree = await namedMap.flush();
  const namedMarker = nodes(tree).find(node => node.type === 'MealMap')?.props.markers[0];
  assert.equal(namedMarker.kind, 'named', 'saved #1592 names render on named pins');
  assert.ok(namedMarker.label.startsWith('Home'));

  // Never saved a location.
  const empty = mountComponent('src/components/map/OwnMealMap.tsx', {zone: 'UTC'}, {fetch: async () => Response.json({places: [], noLocation: 0})});
  empty.render();
  tree = await empty.flush();
  assert.ok(text(tree).includes(en.map.noPlacesYet));
  assert.ok(text(tree).includes(en.map.noPlacesBody));
  assert.ok(nodes(tree).some(node => node.type === 'link' && text(node) === en.map.postAMeal));

  // A failed read offers Try again and never claims the map is empty.
  let attempts = 0;
  const failing = mountComponent('src/components/map/OwnMealMap.tsx', {zone: 'UTC'}, {fetch: async () => { attempts++; return Response.json({}, {status: 503}); }});
  failing.render();
  tree = await failing.flush();
  assert.ok(text(tree).includes(en.map.mapLoadFailedList));
  assert.ok(!text(tree).includes(en.map.noPlacesYet));
  const retry = nodes(tree).find(node => node.type === 'button' && text(node) === en.map.tryAgain);
  retry.props.onClick();
  tree = failing.render();
  tree = await failing.flush();
  assert.ok(attempts >= 2);

  // Tiles failing within the waiting window switches to the list with Try again.
  const tiles = mountComponent('src/components/map/OwnMealMap.tsx', {zone: 'UTC'}, {fetch: async () => Response.json(own)});
  tiles.render();
  tree = await tiles.flush();
  nodes(tree).find(node => node.type === 'MealMap').props.onTilesFailed();
  tree = tiles.render();
  assert.ok(nodes(tree).some(node => node.props?.['data-own-map-tiles-failed']));
  assert.ok(text(tree).includes(en.map.unnamedPlace));
  assert.ok(nodes(tree).some(node => node.type === 'button' && text(node) === en.map.tryAgain));
});

test('area map: two-person intro, empty state, never-saved card, location off, zoom cap, and no meal coordinates', async () => {
  const areas = {areas: [{id: '1:2', lat: 35.65, lng: 139.7, count: 2, meals: [
    {id: uuid(1), handle: 'mika', avatar_url: null, eaten_at: '2026-12-17T02:00:00Z', caption: 'Ramen', photos: [], items: []},
    {id: uuid(2), handle: 'leo', avatar_url: null, eaten_at: '2026-12-17T01:00:00Z', caption: 'Salmon', photos: [], items: []},
  ]}], viewerHasLocation: false};
  const mounted = mountComponent('src/components/map/DiscoverMap.tsx', {signedIn: true}, {
    fetch: async url => { assert.ok(url.startsWith('/api/map/areas?bbox=')); return Response.json(areas); },
    modules: {'@/lib/location/capture': {requestLocation: async () => null}},
  });
  let tree = mounted.render();
  assert.ok(text(tree).includes(en.map.loading));
  tree = await mounted.flush();
  let mapNode = nodes(tree).find(node => node.type === 'MealMap');
  assert.ok(mapNode);
  assert.equal(mapNode.props.maxZoom, mapLib.MAP_AREA_MAX_ZOOM, 'the zoom cap is passed to the map');
  assert.equal(mapNode.props.markers.length, 0, 'no placeholder areas are fetched before the map reports its first bounds');
  mapNode.props.onBoundsChange({minLat: 35.6, minLng: 139.6, maxLat: 35.7, maxLng: 139.8});
  mounted.render();
  tree = await mounted.flush();
  mapNode = nodes(tree).find(node => node.type === 'MealMap');
  assert.equal(mapNode.props.markers[0].kind, 'area');
  assert.equal(mapNode.props.markers[0].count, 2);
  assert.ok(text(tree).includes(en.map.areaIntro));
  assert.ok(text(tree).includes(en.map.areaTwoPeople));
  assert.ok(text(tree).includes(en.map.locationOff), 'location off still opens on a default area');
  assert.ok(text(tree).includes(en.map.yourMealsNotOnMap), 'signed-in viewer with no location sees the card');
  mapNode.props.onMarker('1:2');
  tree = mounted.render();
  assert.ok(nodes(tree).some(node => node.props?.['data-discover-map-area']));
  const links = nodes(tree).filter(node => node.type === 'link' && String(node.props.href).startsWith('/social/'));
  assert.deepEqual(links.map(link => link.props.href), [`/social/${uuid(1)}`, `/social/${uuid(2)}`], 'newest first');

  const empty = mountComponent('src/components/map/DiscoverMap.tsx', {signedIn: false}, {
    fetch: async () => Response.json({areas: [], viewerHasLocation: false}),
    modules: {'@/lib/location/capture': {requestLocation: async () => null}},
  });
  tree = empty.render();
  tree = await empty.flush();
  nodes(tree).find(node => node.type === 'MealMap').props.onBoundsChange({minLat: 35.6, minLng: 139.6, maxLat: 35.7, maxLng: 139.8});
  empty.render();
  tree = await empty.flush();
  assert.ok(text(tree).includes(en.map.noAreasYet));
  assert.ok(text(tree).includes(en.map.noAreasBody));
  assert.ok(!text(tree).includes(en.map.yourMealsNotOnMap), 'signed-out visitors do not get the personal card');
  assert.equal(nodes(tree).some(node => node.props?.['data-discover-map-area']), false);

  const failing = mountComponent('src/components/map/DiscoverMap.tsx', {signedIn: false}, {
    fetch: async () => Response.json({}, {status: 503}),
    modules: {'@/lib/location/capture': {requestLocation: async () => null}},
  });
  tree = failing.render();
  tree = await failing.flush();
  nodes(tree).find(node => node.type === 'MealMap').props.onBoundsChange({minLat: 35.6, minLng: 139.6, maxLat: 35.7, maxLng: 139.8});
  failing.render();
  tree = await failing.flush();
  assert.ok(nodes(tree).some(node => node.props?.['data-discover-map-failed']));
  assert.ok(text(tree).includes(en.map.mapLoadFailed));
});

test('composer: Show on the map is off by default and disabled with its reason', () => {
  const modules = {
    './UploadBar': {default: 'UploadBar'}, './CameraPreview': {default: 'CameraPreview'},
    '@/components/ui/Icon': {Icon: 'Icon'}, '@/components/ui/Button': {Button: 'Button'},
    '@/components/PostHandle': {usePostHandle: () => 'owner'},
    '@/lib/posts/eaten-at': {toLocalInput: () => ''},
    '@/lib/posts/upload-manager': {MAX_SHOTS: 8},
    '@/lib/posts/photo-limit': {photoLimit,isPhotoLimitFull},
    '@/components/VoiceButton': {default: 'VoiceButton', useVoiceActivity: () => ({active: false, activeRef: {current: false}, onActiveChange() {}})},
  };
  const baseProps = {shots: [], caption: '', setCaption() {}, index: 0, setIndex() {}, notEaten: [], setNotEaten() {}, when: null, setWhen() {}, locationEnabled: true, setLocationEnabled() {}, saveAsMeal: false, setSaveAsMeal() {}, busy: false, error: null, pending: 0, onBack() {}, onPhoto() {}, onSearch() {}, onPost() {}, onRetryUpload() {}, storageFailureText: null, onRemove() {}};
  const render = extra => mountComponent('src/components/LightComposer.tsx', {...baseProps, ...extra}, {modules}).render();
  const switchNode = tree => nodes(tree).find(node => node.props?.label === en.capture.show_on_map && typeof node.props?.on === 'boolean');

  let tree = render({showOnMap: false, mapDisabledReason: null});
  let toggle = switchNode(tree);
  assert.ok(toggle, 'Show on the map sits in the composer');
  assert.equal(toggle.props.on, false, 'off by default');
  assert.equal(toggle.props.disabled, false);
  let toggled = false;
  tree = render({showOnMap: false, mapDisabledReason: null, setShowOnMap: value => { toggled = value; }});
  switchNode(tree).props.onChange();
  assert.equal(toggled, true);

  tree = render({showOnMap: false, mapDisabledReason: 'location'});
  toggle = switchNode(tree);
  assert.equal(toggle.props.disabled, true, 'disabled while Save location is off');
  assert.ok(text(tree).includes(en.capture.show_on_map_needs_location));

  tree = render({showOnMap: false, mapDisabledReason: 'audience'});
  toggle = switchNode(tree);
  assert.equal(toggle.props.disabled, true, 'disabled while audience is not Everyone');
  assert.ok(text(tree).includes(en.capture.show_on_map_needs_everyone));
  tree = render({showOnMap: false, mapDisabledReason: null});
  assert.ok(text(tree).includes(en.capture.show_on_map_hint));
});

test('meal page control is owner-only, off unless public with a location, and saves through the owner route', async () => {
  const detail = readFileSync(new URL('../src/components/PostDetail.tsx', import.meta.url), 'utf8');
  assert.match(detail, /owner&&detail\.post\.status==='ready'&&<MealMapControl/);
  assert.match(detail, /owner&&\(detail\.post\.status!=='ready'\|\|detail\.post\.visibility!=='everyone'\)&&<MealVisibilityControl/);
  const mounted = mountComponent('src/components/map/MealMapControl.tsx', {postId: uuid(1), showOnMap: false, hasLocation: true, visibility: 'everyone', status: 'ready'}, {
    fetch: async (url, init) => { assert.equal(url, `/api/posts/${uuid(1)}/map`); assert.equal(init.method, 'PATCH'); assert.deepEqual(JSON.parse(init.body), {show_on_map: true}); return Response.json({id: uuid(1), show_on_map: true}); },
  });
  let tree = mounted.render();
  const control = nodes(tree).find(node => node.type === 'button' && node.props.role === 'switch');
  assert.equal(control.props['aria-checked'], false);
  control.props.onClick();
  tree = mounted.render();
  tree = await mounted.flush();
  assert.equal(nodes(tree).find(node => node.type === 'button' && node.props.role === 'switch').props['aria-checked'], true);

  const blocked = mountComponent('src/components/map/MealMapControl.tsx', {postId: uuid(1), showOnMap: false, hasLocation: true, visibility: 'followers', status: 'ready'});
  tree = blocked.render();
  const disabled = nodes(tree).find(node => node.type === 'button' && node.props.role === 'switch');
  assert.equal(disabled.props.disabled, true);
  assert.ok(text(tree).includes(en.map.showOnMapNeedsEveryone));
});

test('the own-map reader accepts the exact JSON the database function returns (key spelling)', () => {
  const sql = readFileSync(new URL('../supabase/migrations/0173_meals_map.sql', import.meta.url), 'utf8');
  assert.ok(sql.includes("'noLocation'"), 'map_my_places returns the camelCase key the reader accepts');
  assert.ok(!sql.includes("'no_location'"), 'no snake_case key remains');
  const dbShaped = {places: [], noLocation: 3};
  assert.deepEqual(mapLib.parseOwnMapResponse(dbShaped), {places: [], noLocation: 3});
});
