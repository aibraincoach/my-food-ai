// #1592 Round 108: venue copy, place row, choose/search sheet and own map parser.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import {createTranslator} from 'next-intl';
import {englishIntl} from './fixtures/english-intl.mjs';
import {onError, getMessageFallback} from '../src/i18n/strict.ts';
import {venueCategoryLabel, formatVenueDistance} from '../src/lib/venues/category.ts';
import {displayVenueName} from '../src/lib/venues/display.ts';
import {mergeMarkersForScreen, mergedPinSelected, mergedPinTapAction, partitionMergedPlaceIds, parseOwnMapResponse} from '../src/lib/map/map.ts';
import {CDLA_TEXT, APACHE_TEXT, FOURSQUARE_TEXT, OVERTURE_FILTERED_NOTICE} from '../src/lib/venues/licence-texts.ts';

const jsx = (type, props) => ({type, props});
const turn = () => new Promise(resolve => setImmediate(resolve));
const en = JSON.parse(readFileSync(new URL('../messages/en.json', import.meta.url), 'utf8'));
const ja = JSON.parse(readFileSync(new URL('../messages/ja.json', import.meta.url), 'utf8'));
const venue = {id: 'gers-1', name: 'Spillstone Coffee', category: 'coffee_shop', address: '12 Jalan A', lat: 3.15, lng: 101.7, confidence: 0.95, source: 'meta', distance_m: 149};
const nearby = {...venue, id: 'gers-2', name: 'Other Cafe', distance_m: 42};
const sheetProps = {last: null};

function mount(file, {fetch, location = null, hooks} = {}) {
  const code = ts.transpileModule(readFileSync(new URL(`../src/components/${file}.tsx`, import.meta.url), 'utf8'), {compilerOptions: {module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022}}).outputText;
  const slots = []; let cursor = 0; const effects = []; const exports = {};
  const react = hooks ?? {
    useState(initial) { const index = cursor++; if (!(index in slots)) slots[index] = typeof initial === 'function' ? initial() : initial; return [slots[index], value => { slots[index] = typeof value === 'function' ? value(slots[index]) : value; }]; },
    useEffect(run, deps) { const key = JSON.stringify(deps ?? null); const index = cursor++; const previous = slots[index]; if (!previous || previous.key !== key) { slots[index] = {key}; effects.push(run); } },
    useRef(initial) { const index = cursor++; return slots[index] ??= {current: initial}; },
    useCallback: fn => fn,
    useMemo: (factory, deps) => { const key = JSON.stringify(deps ?? null); const index = cursor++; return slots[index]?.key === key ? slots[index].value : (slots[index] = {key, value: factory()}).value; },
  };
  vm.runInNewContext(code, {exports, Date, Intl, Boolean, Array, JSON, Object, Math, Map, Set, String, Number, CustomEvent, AbortController, setTimeout, clearTimeout, console,
    window: new EventTarget(), document: {cookie: '', querySelector: () => null}, fetch: fetch ?? (async () => { throw Error('no fetch'); }),
    require(name) {
      if (name === 'next-intl') return englishIntl;
      if (name === 'react') return react;
      if (name === 'react/jsx-runtime') return {jsx, jsxs: jsx, Fragment: 'fragment'};
      if (name === 'next/navigation') return {useRouter: () => ({refresh() {}})};
      if (name === 'next/link') return {default: 'a'};
      if (name === '@/components/ui/Sheet') return {Sheet: props => { sheetProps.last = props; return jsx('sheet', {children: props.children}); }};
      if (name === '@/components/ui/Button') return {Button: ({children, onClick, disabled, variant, className}) => jsx('button', {onClick, disabled, variant, className, children})};
      if (name === '@/components/ui/Icon') return {Icon: () => jsx('icon', {})};
      if (name === '@/lib/location/capture') return {requestLocation: async () => location};
      if (name === '@/lib/venues/category') return {venueCategoryLabel, formatVenueDistance};
      if (name === '@/lib/venues/validation') return {mealVenueFromRow: row => ({place_id: row.place_id ?? null, name: row.name ?? null, category: row.category ?? null, address: row.address ?? null, distance_m: row.distance_m ?? null, lat: row.lat ?? null, lng: row.lng ?? null, has_location: Boolean(row.has_location)})};
      if (name === '@/lib/venues/display') return {displayVenueName};
      if (name === '@/components/places/ChooseVenueSheet') return {default: props => jsx('ChooseVenueSheet', props)};
      throw Error(name);
    }});
  const expand = node => {
    if (node == null || typeof node !== 'object') return node;
    if (Array.isArray(node)) return node.map(expand);
    if (typeof node.type === 'function') return expand(node.type(node.props));
    return {...node, props: {...node.props, children: expand(node.props?.children)}};
  };
  const render = props => { cursor = 0; return expand(exports.default(props)); };
  const flush = async () => { const runs = effects.splice(0); for (const run of runs) run(); await turn(); await turn(); };
  return {render, flush};
}
function nodes(tree) { if (!tree || typeof tree !== 'object') return []; if (Array.isArray(tree)) return tree.flatMap(nodes); return [tree, ...nodes(tree.props?.children)]; }
function text(tree) { if (tree == null || typeof tree === 'boolean') return ''; if (Array.isArray(tree)) return tree.map(text).join(' '); return typeof tree === 'object' ? text(tree.props?.children) : String(tree); }
function walkSheetOrder(tree) {
  const order = [];
  const walk = node => {
    if (node == null || typeof node === 'boolean') return;
    if (Array.isArray(node)) return node.forEach(walk);
    if (typeof node !== 'object') return;
    if (node.type === 'input' && node.props?.['data-venue-search']) order.push('search');
    if (node.type === 'button' && text(node).includes('Where I am now')) order.push('where');
    if (node.type === 'ul') order.push('list');
    walk(node.props?.children);
  };
  walk(tree);
  return order;
}

test('choose place sheet focuses the panel landmark, not search or close', () => {
  const chosen = mount('places/ChooseVenueSheet', {fetch: async () => Response.json({venues: []})});
  chosen.render({open: true, point: {lat: 3.15, lng: 101.7}, onClose() {}, onPick: async () => {}});
  assert.equal(sheetProps.last?.initialFocus, '[data-sheet-panel]');
});

test('Where I am now sits under search and above the nearby list', async () => {
  const chosen = mount('places/ChooseVenueSheet', {fetch: async () => Response.json({venues: [venue, nearby]})});
  const props = {open: true, currentPlaceId: 'gers-1', point: {lat: 3.15, lng: 101.7}, onClose() {}, onPick: async () => {}};
  let tree = chosen.render(props);
  await chosen.flush();
  tree = chosen.render(props);
  const order = walkSheetOrder(tree);
  const search = order.indexOf('search');
  const where = order.indexOf('where');
  const list = order.indexOf('list');
  assert.ok(search >= 0 && where > search && list > where, order.join(','));
});

test('remove confirm dims nearby rows and blocks pointer events', async () => {
  const chosen = mount('places/ChooseVenueSheet', {fetch: async () => Response.json({venues: [venue, nearby]})});
  const base = {open: true, currentPlaceId: 'gers-1', point: {lat: 3.15, lng: 101.7}, onClose() {}, onRemove: async () => {}};
  let tree = chosen.render({...base, onPick: async () => {}});
  await chosen.flush();
  tree = chosen.render({...base, onPick: async () => {}});
  const searchInput = nodes(tree).find(node => node.type === 'input' && node.props?.['data-venue-search']);
  searchInput.props.onChange({target: {value: 'Other'}});
  tree = chosen.render({...base, onPick: async () => {}});
  await chosen.flush();
  await new Promise(r => setTimeout(r, 300));
  await chosen.flush();
  await turn();
  tree = chosen.render({...base, onPick: async () => {}});
  assert.match(text(tree), /Other Cafe/);
  nodes(tree).find(node => node.type === 'button' && text(node).includes('Remove place')).props.onClick();
  let picked = false;
  const props = {...base, onPick: async () => { picked = true; }};
  tree = chosen.render(props);
  const dim = nodes(tree).find(node => typeof node.props?.className === 'string' && node.props.className.includes('opacity-[0.45]'));
  assert.ok(dim);
  assert.equal(dim.props.inert, true);
  const search = nodes(tree).find(node => node.type === 'input' && node.props?.['data-venue-search']);
  assert.equal(search?.props.value, 'Other');
  assert.equal(search?.props.disabled, true);
  const clearSearch = nodes(tree).find(node => node.type === 'button' && typeof node.props?.className === 'string' && node.props.className.includes('min-h-tap shrink-0 text-detail') && text(node).trim() === en.place.clearSearch);
  assert.ok(clearSearch, `clear search button missing; buttons=${nodes(tree).filter(n => n.type === 'button').map(n => JSON.stringify(text(n))).join(',')}`);
  assert.equal(clearSearch.props.disabled, true);
  const venueRow = nodes(tree).find(node => node.type === 'button' && text(node).includes('Other Cafe'));
  assert.equal(venueRow?.props.disabled, true);
  assert.equal(picked, false, 'onPick spy must be active before any gated control is exercised');
});

test('Japanese venue and day notices use =1 where singular and plural copy differ', () => {
  const tJaDays = createTranslator({locale: 'ja', messages: ja.days, onError, getMessageFallback});
  const tJaPlace = createTranslator({locale: 'ja', messages: ja.place, onError, getMessageFallback});
  assert.equal(tJaPlace('findTheVenueSetsAll', {count: 1}), 'この食事の場所を設定します。');
  assert.match(tJaPlace('findTheVenueSetsAll', {count: 2}), /ここにある2件の食事すべてに場所を設定します。/);
  assert.equal(tJaDays('dayOutageBusy', {count: 1}), '食品データベースが混み合っています。この食事はまもなく完了します。');
  assert.match(tJaDays('dayOutageBusy', {count: 2}), /これらの食事はまもなく完了します。/);
});

test('ja.json avoids CLDR plural one when count 1 must use the singular branch', () => {
  const vars = {count: 1, label: 'L', amount: 0, kcal: 0, waiting: 0, unfinished: 0, month: 'm', handle: 'h', query: 'q'};
  const offenders = [];
  const walk = (messages, prefix) => {
    for (const [key, value] of Object.entries(messages)) {
      const id = prefix ? `${prefix}.${key}` : key;
      if (typeof value === 'string' && /plural,\s*one\s/.test(value)) {
        const oneText = value.match(/plural,\s*one\s*\{([^}]*)\}/)?.[1];
        const otherText = value.match(/other\s*\{([^}]*)\}/)?.[1];
        if (oneText && otherText && otherText.replace(/\{count\}/g, '1').replace(/#/g, '1') !== oneText) {
          const t = createTranslator({locale: 'ja', messages, onError, getMessageFallback});
          const rendered = t(key, vars);
          const fixed = value.replace(/plural,\s*one\s*\{([^}]*)\}/, 'plural, =1 {$1}');
          const tf = createTranslator({locale: 'ja', messages: {...messages, [key]: fixed}, onError, getMessageFallback});
          if (rendered !== tf(key, vars)) offenders.push(id);
        }
      } else if (value && typeof value === 'object') walk(value, id);
    }
  };
  walk(ja, '');
  assert.deepEqual(offenders, []);
});

test('displayVenueName trims stray space before a closing bracket', () => {
  assert.equal(displayVenueName('Spillstone Coffee (Jalan A )'), 'Spillstone Coffee (Jalan A)');
  assert.equal(displayVenueName('  Ramen [Shop] '), 'Ramen [Shop]');
});

test('mergeMarkersForScreen sums counts and stays white when any member is named', () => {
  const markers = [
    {id: 'a', lat: 1, lng: 2, count: 2, kind: 'named', label: 'A'},
    {id: 'b', lat: 1, lng: 2, count: 1, kind: 'unnamed', label: 'B'},
  ];
  const merged = mergeMarkersForScreen(markers, {a: {x: 10, y: 10}, b: {x: 30, y: 10}}, 40);
  assert.equal(merged.length, 1);
  assert.equal(merged[0].count, 3);
  assert.equal(merged[0].kind, 'named');
  assert.deepEqual(merged[0].memberIds, ['a', 'b']);
});

test('mergeMarkersForScreen greys merged pin only when every member is unnamed', () => {
  const markers = [
    {id: 'a', lat: 1, lng: 2, count: 2, kind: 'unnamed', label: 'A'},
    {id: 'b', lat: 1, lng: 2, count: 1, kind: 'unnamed', label: 'B'},
  ];
  const merged = mergeMarkersForScreen(markers, {a: {x: 10, y: 10}, b: {x: 30, y: 10}}, 40);
  assert.equal(merged.length, 1);
  assert.equal(merged[0].kind, 'unnamed');
});

test('merged place list keeps named and unnamed groups apart', () => {
  const isNamed = new Set(['café', 'ramen']);
  const parts = partitionMergedPlaceIds(['z-id', 'café', 'unnamed-1', 'ramen'], id => isNamed.has(id));
  assert.deepEqual(parts, {named: ['café', 'ramen'], unnamed: ['unnamed-1', 'z-id']});
  assert.ok(parts.named.every(id => isNamed.has(id)));
  assert.ok(parts.unnamed.every(id => !isNamed.has(id)));
});

test('Discover area pins never merge with each other or with places', () => {
  const markers = [
    {id: 'area-1', lat: 1, lng: 1, count: 3, kind: 'area', label: 'Area 1'},
    {id: 'area-2', lat: 1, lng: 1, count: 2, kind: 'area', label: 'Area 2'},
    {id: 'p-1', lat: 1, lng: 1, count: 1, kind: 'named', label: 'Place'},
  ];
  const close = {x: 50, y: 50};
  const merged = mergeMarkersForScreen(markers, {'area-1': close, 'area-2': close, 'p-1': close}, 40);
  const areas = merged.filter(pin => pin.kind === 'area');
  assert.equal(areas.length, 2);
  assert.ok(merged.some(pin => pin.memberIds.length === 1 && pin.memberIds[0] === 'p-1'));
});

test('merge order is stable when marker input order changes', () => {
  const positions = {alpha: {x: 0, y: 0}, beta: {x: 10, y: 0}};
  const forward = mergeMarkersForScreen(
    [{id: 'beta', lat: 0, lng: 0, count: 1, kind: 'named', label: 'B'}, {id: 'alpha', lat: 0, lng: 0, count: 1, kind: 'named', label: 'A'}],
    positions,
  );
  const backward = mergeMarkersForScreen(
    [{id: 'alpha', lat: 0, lng: 0, count: 1, kind: 'named', label: 'A'}, {id: 'beta', lat: 0, lng: 0, count: 1, kind: 'named', label: 'B'}],
    positions,
  );
  assert.deepEqual(forward.map(pin => pin.id), backward.map(pin => pin.id));
  assert.deepEqual(forward[0].memberIds, ['alpha', 'beta']);
});

test('changing projected positions re-merges pins after pan or zoom', () => {
  const markers = [
    {id: 'a', lat: 0, lng: 0, count: 1, kind: 'named', label: 'A'},
    {id: 'b', lat: 0, lng: 0, count: 1, kind: 'named', label: 'B'},
  ];
  assert.equal(mergeMarkersForScreen(markers, {a: {x: 0, y: 0}, b: {x: 20, y: 0}}, 40).length, 1);
  assert.equal(mergeMarkersForScreen(markers, {a: {x: 0, y: 0}, b: {x: 80, y: 0}}, 40).length, 2);
});

test('merged pin selection survives when any member was chosen', () => {
  const pin = {id: 'a+b', memberIds: ['a', 'b']};
  assert.equal(mergedPinSelected('b', pin), true);
  assert.equal(mergedPinSelected('c', pin), false);
});

test('merged pin tap zooms until max zoom then lists every place', () => {
  const apart = {a: {lat: 3.15, lng: 101.7}, b: {lat: 3.151, lng: 101.701}};
  assert.equal(mergedPinTapAction(['a', 'b'], 10, 14, apart), 'zoom');
  assert.equal(mergedPinTapAction(['a', 'b'], 13.999, 14, apart), 'list');
  assert.equal(mergedPinTapAction(['only'], 5, 14, apart), 'select');
});

test('merged pin tap zooms when screen overlap hides different coordinates', () => {
  const sameSpot = {a: {lat: 3.15, lng: 101.7}, b: {lat: 3.15, lng: 101.7}};
  const distinct = {a: {lat: 3.15, lng: 101.7}, b: {lat: 3.1505, lng: 101.705}};
  assert.equal(mergedPinTapAction(['a', 'b'], 10, 14, distinct), 'zoom', '50m apart still zooms at mid zoom');
  assert.equal(mergedPinTapAction(['a', 'b'], 10, 14, sameSpot), 'list', 'same lat/lng opens list');
});

test('venue category and distance labels', () => {
  const tEn = createTranslator({locale: 'en', messages: en.place, onError, getMessageFallback});
  const tJa = createTranslator({locale: 'ja', messages: ja.place, onError, getMessageFallback});
  assert.equal(venueCategoryLabel('coffee_shop', k => tEn(k)), 'Café');
  assert.equal(venueCategoryLabel('fast_food_restaurant', k => tEn(k)), 'Fast food');
  assert.equal(venueCategoryLabel('some_new_kind', k => tEn(k)), 'Place to eat');
  assert.equal(venueCategoryLabel('ramen_restaurant', k => tEn(k)), 'Ramen Restaurant');
  assert.equal(venueCategoryLabel('ramen_restaurant', k => tJa(k)), 'ラーメン店');
  assert.equal(venueCategoryLabel(null, k => tEn(k)), null);
  assert.equal(formatVenueDistance(42), '0.1 km');
  assert.equal(formatVenueDistance(99), '0.1 km');
  assert.equal(formatVenueDistance(149), '0.1 km');
  assert.equal(formatVenueDistance(150), '0.2 km');
  assert.equal(formatVenueDistance(null), null);
});

test('place row shows the venue, category and distance, or No place with Add a place', () => {
  const withVenue = mount('places/MealVenueSection');
  const tree = withVenue.render({postId: 'p', initial: {place_id: 'gers-1', name: 'Spillstone Coffee', category: 'coffee_shop', address: null, distance_m: 150, lat: 3.15, lng: 101.7, has_location: true}});
  const body = text(tree);
  assert.match(body, /Place: Spillstone Coffee/);
  assert.match(body, /Change/);
  assert.match(body, /Café · 0\.2 km/);
  assert.match(body, /Only you see this\./);
  assert.equal(nodes(tree).find(node => node.type === 'ChooseVenueSheet')?.props?.currentPlaceId, 'gers-1');
  const noVenue = mount('places/MealVenueSection');
  const plain = text(noVenue.render({postId: 'p', initial: {place_id: null, name: null, category: null, address: null, distance_m: null, lat: null, lng: null, has_location: false}}));
  assert.match(plain, /No place/);
  assert.match(plain, /Add a place/);
  assert.match(plain, /Only you see this\./);
});

test('Choose a place sheet: nearby list, Current not a move target, search states and Where I am now', async () => {
  const calls = [];
  const fetcher = async url => {
    calls.push(url);
    if (url.startsWith('/api/venues/nearby')) return Response.json({venues: [venue, nearby]});
    if (url.includes('q=nothing')) return Response.json({venues: []});
    return Response.json({venues: [venue]});
  };
  const sheet = mount('places/ChooseVenueSheet', {fetch: fetcher, location: {lat: 3.16, lng: 101.71, accuracy_m: 5}});
  const props = {open: true, currentPlaceId: 'gers-1', point: {lat: 3.15, lng: 101.7}, onClose() {}, onPick: async () => {}};
  let tree = sheet.render(props);
  await sheet.flush();
  tree = sheet.render(props);
  const body = text(tree);
  assert.match(body, /Choose a place/);
  assert.match(body, /Nearby places\. Only you see them\./);
  assert.doesNotMatch(body, /^Only you see them\.$/m);
  assert.match(body, /Spillstone Coffee/);
  assert.match(body, /Current/);
  assert.doesNotMatch(body, /Spillstone Coffee\s+· Current/);
  assert.match(body, /Other Cafe/);
  assert.match(body, /Café · 0\.1 km/);
  assert.match(body, /Place data: Overture Maps\./);
  const buttons = nodes(tree).filter(node => node.type === 'button');
  assert.equal(buttons.find(button => text(button).includes('Spillstone Coffee'))?.props?.disabled, true, 'Current is not a move target');
  assert.equal(buttons.find(button => text(button).includes('Other Cafe'))?.props?.disabled, false);
  assert.ok(buttons.some(button => text(button).includes('Where I am now')));
  assert.ok(buttons.some(button => text(button) === 'Cancel'));

  // Where I am now reads the location once and reloads nearby around it.
  buttons.find(button => text(button).includes('Where I am now')).props.onClick();
  await turn(); await turn(); await turn();
  tree = sheet.render(props);
  await sheet.flush(); await sheet.flush();
  tree = sheet.render(props);
  assert.ok(calls.some(url => url === '/api/venues/nearby?lat=3.16&lng=101.71'), 'nearby reloads at the new point: ' + JSON.stringify(calls));

  // Search by name.
  const input = nodes(tree).find(node => node.type === 'input');
  input.props.onChange({target: {value: 'other'}});
  tree = sheet.render(props);
  await sheet.flush();
  await new Promise(resolve => setTimeout(resolve, 350));
  await turn(); await turn();
  tree = sheet.render(props);
  assert.match(text(tree), /Only you see them\./);
  assert.doesNotMatch(text(tree), /Nearby places\. Only you see them\./);
  assert.ok(calls.some(url => url.includes('/api/venues/search?') && url.includes('q=other')));
  input.props.onChange({target: {value: 'nothing'}});
  tree = sheet.render(props);
  await sheet.flush();
  await new Promise(resolve => setTimeout(resolve, 350));
  await turn(); await turn();
  tree = sheet.render(props);
  assert.match(text(tree), /No places match “nothing”\./);
  assert.ok(nodes(tree).some(node => node.type === 'button' && text(node) === 'Try another name'));
});

test('Choose a place sheet with no saved point shows no-nearby fallback without errors', async () => {
  const sheet = mount('places/ChooseVenueSheet', {fetch: async () => { throw Error('nearby must not run without a point'); }});
  const props = {open: true, point: null, onClose() {}, onPick: async () => {}};
  let tree = sheet.render(props);
  await sheet.flush();
  tree = sheet.render(props);
  const body = text(tree);
  assert.match(body, /No places found nearby\. Search by name\./);
  assert.doesNotMatch(body, /Search failed|Could not load/i);
  assert.ok(nodes(tree).some(node => node.type === 'button' && text(node).includes('Where I am now')));

  const input = nodes(tree).find(node => node.type === 'input');
  input.props.onChange({target: {value: 'ramen'}});
  tree = sheet.render(props);
  await sheet.flush();
  assert.match(text(tree), /No places match “ramen”\./);
  assert.ok(nodes(tree).some(node => node.type === 'button' && text(node).includes('Where I am now')));
});

test('successful venue change keeps the pick when the re-read fails', async () => {
  const fetcher = async (url, init) => {
    if (init?.method === 'POST') return Response.json({ok: true});
    if (String(url).includes('/api/posts/') && String(url).endsWith('/venue')) return new Response('', {status: 503});
    return Response.json({venues: [nearby]});
  };
  const section = mount('places/MealVenueSection', {fetch: fetcher});
  const props = {postId: 'p', initial: {place_id: null, name: null, category: null, address: null, distance_m: null, lat: 3.15, lng: 101.7, has_location: true}};
  let tree = section.render(props);
  const sheet = nodes(tree).find(node => node.type === 'ChooseVenueSheet');
  await sheet.props.onPick(nearby, {lat: 3.15, lng: 101.7});
  await turn(); await turn();
  tree = section.render(props);
  const body = text(tree);
  assert.match(body, /Place: Other Cafe/);
  assert.doesNotMatch(body, /Could not change/);
});

test('stale unlink re-read does not undo a newer venue pick', async () => {
  let releaseUnlinkRead;
  const unlinkReadGate = new Promise(resolve => { releaseUnlinkRead = resolve; });
  let venueGets = 0;
  const fetcher = async (url, init) => {
    const body = init?.body ? JSON.parse(init.body) : null;
    if (init?.method === 'POST') return Response.json({ok: true});
    if (String(url).includes('/api/posts/') && String(url).endsWith('/venue')) {
      venueGets += 1;
      if (venueGets === 1) {
        await unlinkReadGate;
        return Response.json({
          place_id: null, name: null, category: null, address: null, distance_m: null,
          lat: null, lng: null, has_location: false,
        });
      }
      return Response.json({
        place_id: nearby.id, name: nearby.name, category: nearby.category, address: nearby.address,
        distance_m: nearby.distance_m, lat: nearby.lat, lng: nearby.lng, has_location: true,
      });
    }
    return Response.json({venues: [venue, nearby]});
  };
  const section = mount('places/MealVenueSection', {fetch: fetcher});
  const props = {
    postId: 'p',
    initial: {
      place_id: 'gers-1', name: 'Spillstone Coffee', category: 'coffee_shop', address: null,
      distance_m: 40, lat: 3.1579, lng: 101.7116, has_location: true,
    },
  };
  let tree = section.render(props);
  nodes(tree).find(node => node.type === 'button' && text(node) === 'Change').props.onClick();
  await turn();
  tree = section.render(props);
  const sheet = nodes(tree).find(node => node.type === 'ChooseVenueSheet');
  const removePromise = sheet.props.onRemove();
  await turn();
  await sheet.props.onPick(nearby, {lat: 3.15, lng: 101.7});
  releaseUnlinkRead();
  await removePromise;
  await turn(); await turn();
  tree = section.render(props);
  const body = text(tree);
  assert.match(body, /Other Cafe/);
  assert.doesNotMatch(body, /No place/);
});

test('late unlink re-read, refused (500), does not undo a newer venue pick', async () => {
  let releaseUnlinkRead;
  const unlinkReadGate = new Promise(resolve => { releaseUnlinkRead = resolve; });
  let venueGets = 0;
  const fetcher = async (url, init) => {
    const body = init?.body ? JSON.parse(init.body) : null;
    if (init?.method === 'POST') return Response.json({ok: true});
    if (String(url).includes('/api/posts/') && String(url).endsWith('/venue')) {
      venueGets += 1;
      if (venueGets === 1) {
        await unlinkReadGate;
        return new Response('{}', {status: 500});
      }
      return Response.json({
        place_id: nearby.id, name: nearby.name, category: nearby.category, address: nearby.address,
        distance_m: nearby.distance_m, lat: nearby.lat, lng: nearby.lng, has_location: true,
      });
    }
    return Response.json({venues: [venue, nearby]});
  };
  const section = mount('places/MealVenueSection', {fetch: fetcher});
  const props = {
    postId: 'p',
    initial: {
      place_id: 'gers-1', name: 'Spillstone Coffee', category: 'coffee_shop', address: null,
      distance_m: 40, lat: 3.1579, lng: 101.7116, has_location: true,
    },
  };
  let tree = section.render(props);
  nodes(tree).find(node => node.type === 'button' && text(node) === 'Change').props.onClick();
  await turn();
  tree = section.render(props);
  const sheet = nodes(tree).find(node => node.type === 'ChooseVenueSheet');
  const removePromise = sheet.props.onRemove();
  await turn();
  await sheet.props.onPick(nearby, {lat: 3.15, lng: 101.7});
  releaseUnlinkRead();
  await removePromise;
  await turn(); await turn();
  tree = section.render(props);
  const body = text(tree);
  assert.match(body, /Other Cafe/);
  assert.doesNotMatch(body, /No place/);
});

test('late unlink re-read, dropped (network), does not undo a newer venue pick', async () => {
  let releaseUnlinkRead;
  const unlinkReadGate = new Promise(resolve => { releaseUnlinkRead = resolve; });
  let venueGets = 0;
  const fetcher = async (url, init) => {
    const body = init?.body ? JSON.parse(init.body) : null;
    if (init?.method === 'POST') return Response.json({ok: true});
    if (String(url).includes('/api/posts/') && String(url).endsWith('/venue')) {
      venueGets += 1;
      if (venueGets === 1) {
        await unlinkReadGate;
        throw new TypeError('network');
      }
      return Response.json({
        place_id: nearby.id, name: nearby.name, category: nearby.category, address: nearby.address,
        distance_m: nearby.distance_m, lat: nearby.lat, lng: nearby.lng, has_location: true,
      });
    }
    return Response.json({venues: [venue, nearby]});
  };
  const section = mount('places/MealVenueSection', {fetch: fetcher});
  const props = {
    postId: 'p',
    initial: {
      place_id: 'gers-1', name: 'Spillstone Coffee', category: 'coffee_shop', address: null,
      distance_m: 40, lat: 3.1579, lng: 101.7116, has_location: true,
    },
  };
  let tree = section.render(props);
  nodes(tree).find(node => node.type === 'button' && text(node) === 'Change').props.onClick();
  await turn();
  tree = section.render(props);
  const sheet = nodes(tree).find(node => node.type === 'ChooseVenueSheet');
  const removePromise = sheet.props.onRemove();
  await turn();
  await sheet.props.onPick(nearby, {lat: 3.15, lng: 101.7});
  releaseUnlinkRead();
  await removePromise;
  await turn(); await turn();
  tree = section.render(props);
  const body = text(tree);
  assert.match(body, /Other Cafe/);
  assert.doesNotMatch(body, /No place/);
});


test('successful remove place clears the venue when the re-read fails', async () => {
  let reads = 0;
  const fetcher = async (url, init) => {
    const body = init?.body ? JSON.parse(init.body) : null;
    if (init?.method === 'POST' && body?.action === 'unlink') return Response.json({ok: true});
    if (String(url).includes('/api/posts/') && String(url).endsWith('/venue')) {
      reads += 1;
      throw Error('network dropped after unlink');
    }
    return Response.json({venues: [venue, nearby]});
  };
  const section = mount('places/MealVenueSection', {fetch: fetcher});
  const props = {
    postId: 'p',
    initial: {
      place_id: 'gers-1', name: 'Spillstone Coffee', category: 'coffee_shop', address: null,
      distance_m: 40, lat: 3.1579, lng: 101.7116, has_location: true,
    },
  };
  let tree = section.render(props);
  nodes(tree).find(node => node.type === 'button' && text(node) === 'Change').props.onClick();
  await turn();
  tree = section.render(props);
  const sheet = nodes(tree).find(node => node.type === 'ChooseVenueSheet');
  assert.ok(sheet?.props?.onRemove);
  await sheet.props.onRemove();
  await turn(); await turn();
  tree = section.render(props);
  const body = text(tree);
  assert.equal(reads, 1);
  assert.match(body, /No place/);
  assert.doesNotMatch(body, /Could not change/);
});

test('Choose a place sheet shows the no-nearby state and a failed change with Try again', async () => {
  const fetcher = async () => Response.json({venues: []});
  const sheet = mount('places/ChooseVenueSheet', {fetch: fetcher});
  const props = {open: true, point: {lat: 3.15, lng: 101.7}, onClose() {}, onPick: async () => { throw Error('no'); }};
  let tree = sheet.render(props);
  await sheet.flush();
  tree = sheet.render(props);
  assert.match(text(tree), /No places found nearby\. Search by name\./);

  const withRows = mount('places/ChooseVenueSheet', {fetch: async () => Response.json({venues: [nearby]})});
  let t2 = withRows.render(props);
  await withRows.flush();
  t2 = withRows.render(props);
  nodes(t2).filter(node => node.type === 'button').find(button => text(button).includes('Other Cafe')).props.onClick();
  await turn(); await turn();
  t2 = withRows.render(props);
  assert.match(text(t2), /Could not change\./);
  assert.ok(nodes(t2).some(node => node.type === 'button' && text(node) === 'Try again'));
});

test('own map parser accepts venue names and grey pins, and rejects bad shapes', () => {
  const meal = {id: '10000000-0000-4000-8000-000000000001', caption: 'Ramen', eaten_at: '2026-12-20T12:00:00Z', kcal: 500};
  const venuePin = {id: 'venue:gers-1', name: 'Spillstone Coffee', venue_id: 'gers-1', area_id: '3:101', lat: 3.15, lng: 101.7, count: 1, meals: [meal]};
  const greyPin = {id: '3:101', name: null, venue_id: null, area_id: '3:101', lat: 3.15, lng: 101.7, count: 1, meals: [meal]};
  const parsed = parseOwnMapResponse({places: [venuePin, greyPin], noLocation: 0});
  assert.ok(parsed);
  assert.equal(parsed.places[0].name, 'Spillstone Coffee');
  assert.equal(parsed.places[0].venueId, 'gers-1');
  assert.equal(parsed.places[0].areaId, '3:101');
  assert.equal(parsed.places[1].name, null);
  assert.equal(parseOwnMapResponse({places: [{...venuePin, name: 5}], noLocation: 0}), null);
  assert.equal(parseOwnMapResponse({places: [{...venuePin, venue_id: 5}], noLocation: 0}), null);
  assert.equal(parseOwnMapResponse({places: [{...venuePin, area_id: ''}], noLocation: 0}), null);
});

test('Cancel during search closes the sheet without changing the meal', async () => {
  const fetcher = async url => {
    if (url.startsWith('/api/venues/nearby')) return Response.json({venues: [venue]});
    return Response.json({venues: []});
  };
  let closed = false;
  let picked = false;
  const sheet = mount('places/ChooseVenueSheet', {fetch: fetcher});
  const props = {open: true, currentPlaceId: 'gers-1', point: {lat: 3.15, lng: 101.7}, onClose: () => { closed = true; }, onPick: async () => { picked = true; }};
  let tree = sheet.render(props);
  await sheet.flush();
  tree = sheet.render(props);
  nodes(tree).find(node => node.type === 'input').props.onChange({target: {value: 'other'}});
  tree = sheet.render(props);
  await sheet.flush();
  const cancel = nodes(tree).find(node => node.type === 'button' && node.props?.variant === 'secondary' && text(node) === en.place.cancel);
  assert.ok(cancel);
  cancel.props.onClick();
  assert.equal(closed, true);
  assert.equal(picked, false);
});

test('venue sheet pins cancel at 48px in the footer', async () => {
  const sheet = mount('places/ChooseVenueSheet', {fetch: async () => Response.json({venues: [venue]})});
  const props = {open: true, point: {lat: 3.15, lng: 101.7}, onClose() {}, onPick: async () => {}};
  let tree = sheet.render(props);
  await sheet.flush();
  tree = sheet.render(props);
  const cancel = nodes(tree).find(node => node.type === 'button' && node.props?.variant === 'secondary' && text(node) === en.place.cancel);
  assert.match(cancel?.props?.className ?? '', /min-h-field-h/);
  assert.match(cancel?.props?.className ?? '', /shrink-0/);
  assert.ok(sheetProps.last?.panelClassName?.includes('desktop:w-[440px]'));
  assert.ok(sheetProps.last?.panelStyle?.paddingBottom === 0);
});

test('Where I am now row is 52px tall with hint spacing above the divider', async () => {
  const sheet = mount('places/ChooseVenueSheet', {fetch: async () => Response.json({venues: [venue]})});
  const props = {open: true, point: {lat: 3.15, lng: 101.7}, onClose() {}, onPick: async () => {}};
  let tree = sheet.render(props);
  await sheet.flush();
  tree = sheet.render(props);
  const row = nodes(tree).find(node => node.type === 'button' && text(node).includes('Where I am now'));
  assert.match(row?.props?.className ?? '', /min-h-\[52px\]/);
  assert.match(row?.props?.className ?? '', /border-b/);
});

test('Add a place aligns to the right like Change', () => {
  const noVenue = mount('places/MealVenueSection');
  const tree = noVenue.render({postId: 'p', initial: {place_id: null, name: null, category: null, address: null, distance_m: null, lat: null, lng: null, has_location: false}});
  const add = nodes(tree).find(node => node.type === 'button' && text(node) === 'Add a place');
  assert.match(add?.props?.className ?? '', /shrink-0/);
  const row = nodes(tree).find(node => typeof node.props?.className === 'string' && node.props.className.includes('justify-between'));
  assert.ok(row);
});

test('venue names use balance and Japanese auto-phrase line breaking', async () => {
  const sheet = mount('places/ChooseVenueSheet', {fetch: async () => Response.json({venues: [venue]})});
  const props = {open: true, point: {lat: 3.15, lng: 101.7}, onClose() {}, onPick: async () => {}};
  let tree = sheet.render(props);
  await sheet.flush();
  tree = sheet.render(props);
  const name = nodes(tree).find(node => typeof node.props?.className === 'string' && node.props.className.includes('text-balance'));
  assert.ok(name);
  assert.match(name.props.className, /text-balance/);
});

test('remove confirm uses neutral title, muted body and filled destructive confirm', async () => {
  const sheet = mount('places/ChooseVenueSheet', {fetch: async () => Response.json({venues: [venue, nearby]})});
  const base = {open: true, currentPlaceId: 'gers-1', point: {lat: 3.15, lng: 101.7}, onClose() {}, onRemove: async () => {}};
  let tree = sheet.render({...base, onPick: async () => {}});
  await sheet.flush();
  tree = sheet.render({...base, onPick: async () => {}});
  nodes(tree).find(node => node.type === 'button' && text(node).trim() === 'Remove place' && String(node.props?.className ?? '').includes('underline'))?.props.onClick();
  tree = sheet.render({...base, onPick: async () => {}});
  const title = nodes(tree).find(node => node.type === 'h3');
  assert.match(title?.props?.className ?? '', /text-text/);
  const confirm = nodes(tree).find(node => node.type === 'button' && text(node).includes('Remove place') && node.props?.className?.includes('B02A2D') && !String(node.props?.className ?? '').includes('underline'));
  assert.ok(confirm);
  const row = nodes(tree).find(node => typeof node.props?.className === 'string' && node.props.className.includes('grid-cols-2'));
  assert.ok(row, 'remove buttons share one equal-width row');
});

test('desktop-post-dialog centering does not apply to venue sheet panel', () => {
  const globals = readFileSync(new URL('../src/app/globals.css', import.meta.url), 'utf8');
  assert.match(globals, /\.desktop-post-dialog \[role="dialog"\]:not\(:has\(\[data-venue-sheet\]\)\)/);
});

test('venue sheet desktop panel hides drag handle', () => {
  const chosen = mount('places/ChooseVenueSheet', {fetch: async () => Response.json({venues: []})});
  chosen.render({open: true, point: {lat: 3.15, lng: 101.7}, onClose() {}, onPick: async () => {}});
  assert.ok(sheetProps.last?.panelClassName?.includes('desktop:[&>:first-child]:hidden'));
});

test('Japanese place strings exist and the notices licence texts are present', () => {
  for (const key of ['choosePlace', 'nearbySubtitle', 'onlyYouSeeThem', 'searchByName', 'whereIAmNow', 'whereIAmNowHint', 'noNearby', 'noResults', 'removeTitle', 'removeBody', 'findTheVenue', 'placeDataAttribution', 'choosePlaceAtCapture']) {
    assert.ok(en.place[key], 'en.place.' + key);
    assert.ok(ja.place[key], 'ja.place.' + key);
    assert.notEqual(en.place[key], ja.place[key], key);
  }
  assert.match(CDLA_TEXT, /Community Data License Agreement/);
  assert.match(APACHE_TEXT, /Apache License/);
  assert.match(FOURSQUARE_TEXT, /Foursquare/);
  assert.match(OVERTURE_FILTERED_NOTICE, /filtered subset/);
  const notices = readFileSync(new URL('../src/app/notices/page.tsx', import.meta.url), 'utf8');
  assert.match(notices, /CDLA/);
  assert.match(notices, /APACHE/);
  assert.match(notices, /FOURSQUARE/);
});
