import {tableCredits} from '../src/lib/foods/refs.ts';
// #1827 Part B: the Meds & vitamins sheet, Days rows/count/mark and edit/delete/undo.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import React from 'react';
import {createRequire} from 'node:module';
const requireReal = createRequire(import.meta.url);
const jsxRuntime = requireReal('react/jsx-runtime');
import {renderToStaticMarkup} from 'react-dom/server';
import {createTranslator} from 'next-intl';
import * as meds from '../src/lib/meds/meds.ts';
import * as formats from '../src/i18n/format.ts';
import * as totals from '../src/lib/nutrition/totals.ts';
import {nutritionTranslator} from '../src/i18n/nutrition.ts';
import {tokens} from '../src/lib/theme/tokens.ts';
import {calendarDayValues} from '../src/i18n/days.ts';
import {dateInZone, shiftDay} from '../src/lib/posts/days.ts';

const dict = Object.fromEntries(['en', 'ja'].map(locale => [locale, JSON.parse(fs.readFileSync(new URL('../messages/' + locale + '.json', import.meta.url), 'utf8'))]));
const intl = locale => ({useLocale: () => locale, useTranslations: namespace => createTranslator({locale, namespace, messages: dict[locale], onError: error => {throw error;}})});
const compile = (rel, kind = ts.ScriptKind.TSX) => ts.transpileModule(fs.readFileSync(new URL('../' + rel, import.meta.url), 'utf8'), {compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX}}).outputText;
const jsx = (type, props) => ({type, props: props ?? {}});
const Fragment = 'fragment';
function nodes(tree) { if (tree == null || typeof tree === 'boolean') return []; if (Array.isArray(tree)) return tree.flatMap(nodes); return typeof tree === 'object' ? [tree, ...nodes(tree.props?.children)] : []; }
function text(tree) { if (tree == null || typeof tree === 'boolean') return ''; if (Array.isArray(tree)) return tree.map(text).join(''); return typeof tree === 'object' ? text(tree.props?.children) : String(tree); }

test('entry validation: name 1-60, amount above 0 with decimals, eight units, time up to one hour ahead', () => {
  const now = Date.UTC(2026, 11, 17, 12, 0, 0);
  assert.equal(meds.validMedName('Magnesium'), 'Magnesium');
  assert.equal(meds.validMedName('x'.repeat(60)), 'x'.repeat(60));
  assert.equal(meds.validMedName('x'.repeat(61)), null);
  assert.equal(meds.validMedName('   '), null);
  assert.equal(meds.validMedAmount(0.5), 0.5);
  assert.equal(meds.validMedAmount(0), null);
  assert.equal(meds.validMedAmount(-1), null);
  assert.equal(meds.validMedAmount('200'), null);
  for (const unit of ['mg', 'mcg', 'g', 'IU', 'mL', 'tablet', 'capsule', 'dose']) assert.equal(meds.validMedUnit(unit), true, unit);
  assert.equal(meds.validMedUnit('oz'), false);
  assert.equal(meds.validMedTakenAt(new Date(now + 60 * 60 * 1000).toISOString(), now), new Date(now + 60 * 60 * 1000).toISOString());
  assert.equal(meds.validMedTakenAt(new Date(now + 60 * 60 * 1000 + 1).toISOString(), now), null);
  assert.equal(meds.validMedTakenAt(new Date(now + 2 * 60 * 60 * 1000).toISOString(), now), null);
  assert.equal(meds.validMedTakenAt('not a time', now), null);
  assert.equal(meds.parseMedAmountInput('0.5'), 0.5);
  assert.equal(meds.parseMedAmountInput('0'), null);
  assert.equal(meds.parseMedAmountInput('abc'), null);
  assert.equal(meds.medEntrySaveEnabled('', '5'), false);
  assert.equal(meds.medEntrySaveEnabled('Zinc', ''), false);
  assert.equal(meds.medEntrySaveEnabled('Zinc', 'abc'), false);
  assert.equal(meds.medEntrySaveEnabled('Zinc', '0'), false);
  assert.equal(meds.medEntrySaveEnabled('Zinc', '0.5'), true);
  assert.equal(meds.medEntrySaveEnabled('Zinc', '0.5', ''), false, 'cleared time keeps Save off');
  assert.equal(meds.medEntrySaveEnabled('Zinc', '0.5', new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString()), false, 'more than one hour ahead keeps Save off');
  assert.equal(meds.medEntrySaveEnabled('Zinc', '0.5', new Date().toISOString()), true, 'a valid time keeps Save on');
  assert.equal(meds.validMedTimeInput('not a time'), false);
  assert.equal(meds.validMedTimeInput(''), false);
  assert.deepEqual(meds.recentNames([{name: 'A'}, {name: 'B'}, {name: 'A'}, {name: 'C'}, {name: 'D'}, {name: 'E'}, {name: 'F'}, {name: 'G'}, {name: 'H'}, {name: 'I'}]), ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H']);
  assert.deepEqual(meds.sortMedEntries([{id: 'b', takenAt: '2026-12-17T09:00:00Z'}, {id: 'a', takenAt: '2026-12-17T08:05:00Z'}]).map(entry => entry.id), ['a', 'b']);
});

function sheetHarness(locale = 'en', fetchHandler) {
  const state = [], effects = [], events = [], calls = [];
  let cursor = 0, dirty = false, props = {}, tree;
  const timers = new Map(); let nextTimer = 1, clock = 0;
  const setTimeout = (fn, ms) => { const id = nextTimer++; timers.set(id, {fn, at: clock + ms}); return id; };
  const clearTimeout = id => { timers.delete(id); };
  const listeners = new Map();
  const same = (a, b) => a && b && a.length === b.length && a.every((value, index) => Object.is(value, b[index]));
  const hooks = {
    useState(initial) { const index = cursor++; if (!(index in state)) state[index] = typeof initial === 'function' ? initial() : initial; return [state[index], value => { const next = typeof value === 'function' ? value(state[index]) : value; if (!Object.is(next, state[index])) { state[index] = next; dirty = true; } }]; },
    useEffect(fn, deps) { const index = cursor++; if (!same(state[index]?.deps, deps)) { const previous = state[index]; state[index] = {deps, cleanup: previous?.cleanup}; effects.push(() => { previous?.cleanup?.(); state[index].cleanup = fn(); }); } },
    useRef(initial) { const index = cursor++; return state[index] ??= {current: initial}; },
  };
  const window = {
    addEventListener(name, fn) { listeners.set(name, fn); }, removeEventListener(name, fn) { if (listeners.get(name) === fn) listeners.delete(name); },
    dispatchEvent(event) { events.push(event); listeners.get(event.type)?.(event); },
  };
  const fetch = async (url, options) => { calls.push({url: String(url), method: options?.method ?? 'GET', body: options?.body}); return fetchHandler(String(url), options); };
  const exports = {};
  vm.runInNewContext(compile('src/components/MedsVitaminsSheet.tsx'), {
    exports, Response, CustomEvent, Date, console, window, document: {activeElement: null}, fetch, setTimeout, clearTimeout,
    require(name) {
      if (name === 'next-intl') return {useTranslations: intl(locale).useTranslations};
      if (name === 'react') return hooks;
      if (name === 'react-dom') return {createPortal: node => node};
      if (name === 'react/jsx-runtime') return {jsx: (type, props) => typeof type === 'function' ? type(props) : {type, props}, jsxs: (type, props) => typeof type === 'function' ? type(props) : {type, props}, Fragment};
      if (name === '@/components/ui/Sheet') return {Sheet: ({open, onClose, label, children}) => ({type: 'sheet', props: {open, onClose, label, children}})};
      if (name === '@/components/ui/Field') return {Field: props => ({type: 'field', props})};
      if (name === '@/components/ui/Button') return {Button: props => ({type: 'button', props})};
      if (name === '@/components/UndoToast') return {default: props => ({type: 'undo-toast', props})};
      if (name === '@/lib/ui/modal') return {modalReturnTarget: () => ({trigger: null})};
      if (name === '@/lib/posts/eaten-at') return {toLocalInput: date => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}T${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`};
      if (name === '@/lib/meds/meds') return meds;
      if (name === '@/lib/auth/fetch-as') return {fetchAs: (_person, ...request) => fetch(...request)};
      if (name === '@/lib/auth/stored-session-owner') return {storedSessionOwner: () => 'a'};
      throw Error('Unexpected module ' + name);
    },
  });
  function render() {
    cursor = 0; dirty = false;
    tree = exports.default(props);
    while (effects.length) effects.shift()();
    return tree;
  }
  const api = {
    events, calls,
    open(detail) { if (!tree) render(); window.dispatchEvent({type: 'open-entry', detail}); render(); },
    edit(entry) { if (!tree) render(); window.dispatchEvent({type: 'edit-meds-entry', detail: {entry}}); render(); },
    fire(type, detail) { if (!tree) render(); window.dispatchEvent({type, detail}); render(); },
    render,
    async settle() { for (let i = 0; i < 8; i++) { await new Promise(resolve => setImmediate(resolve)); if (dirty) render(); } render(); },
    get tree() { return tree; },
    sheet() { return nodes(tree).find(node => node.type === 'sheet'); },
    field(label) { return nodes(tree).find(node => node.type === 'field' && node.props.label === label); },
    button(label) { return nodes(tree).find(node => node.type === 'button' && text(node) === label); },
    async type(label, value) { api.field(label).props.onChange({target: {value}}); render(); },
    async tap(label) { const button = api.button(label); assert.ok(button, 'button ' + label); button.props.onClick(); await api.settle(); },
    advance(ms) { clock += ms; for (const [id, timer] of [...timers]) { if (timer.at <= clock) { timers.delete(id); timer.fn(); } } render(); },
    toast() { return nodes(tree).find(node => node.type === 'undo-toast'); },
  };
  return api;
}

test('the sheet opens as drawn: recent chips, Save disabled until name and amount are valid, then POSTs', async () => {
  const h = sheetHarness('en', async (url, options) => {
    if (!options?.method) return Response.json({recent: ['Vitamin D', 'Magnesium']});
    return Response.json({entry: {id: 'e1', name: 'Magnesium', amount: 0.5, unit: 'mg', takenAt: '2026-12-17T08:05:00.000Z'}}, {status: 201});
  });
  h.render();
  assert.equal(h.sheet().props.open, false);
  h.open({entry: 'meds'});
  await h.settle();
  assert.equal(h.sheet().props.open, true);
  assert.equal(h.sheet().props.label, 'Log something you took');
  assert.ok(h.calls.some(call => call.url === '/api/meds-vitamins' && call.method === 'GET'));
  assert.ok(nodes(h.tree).some(node => node.type === 'button' && text(node) === 'Vitamin D'));
  assert.ok(nodes(h.tree).some(node => node.type === 'button' && text(node) === 'Magnesium'));
  assert.equal(h.button('Save').props.disabled, true);
  await h.type('Name', 'Magnesium');
  assert.equal(h.button('Save').props.disabled, true);
  await h.type('Amount', 'abc');
  assert.equal(h.button('Save').props.disabled, true);
  await h.type('Amount', '0');
  assert.equal(h.button('Save').props.disabled, true);
  await h.type('Amount', '0.5');
  assert.equal(h.button('Save').props.disabled, false);
  // Info lines and no-calorie line are on the sheet.
  assert.ok(text(h.tree).includes('Only you can see this. It is never posted, shown in Discover or put in a shared link.'));
  assert.ok(text(h.tree).includes('No calories. Your meal totals don’t change.'));
  await h.tap('Save');
  const post = h.calls.find(call => call.method === 'POST');
  assert.ok(post, 'POST sent');
  const body = JSON.parse(post.body);
  assert.equal(body.name, 'Magnesium');
  assert.equal(body.amount, 0.5);
  assert.equal(body.unit, 'mg');
  assert.ok(Number.isFinite(Date.parse(body.taken_at)));
  assert.equal(h.sheet().props.open, false);
  assert.ok(h.events.some(event => event.type === 'meds-changed'));
  // Tapping a recent chip fills the name.
  h.open({entry: 'meds'});
  await h.settle();
  nodes(h.tree).find(node => node.type === 'button' && text(node) === 'Vitamin D').props.onClick();
  h.render();
  assert.equal(h.field('Name').props.value, 'Vitamin D');
});

test('a failed save keeps the sheet open with the entry kept and retries on Try again', async () => {
  let attempts = 0;
  const h = sheetHarness('en', async (url, options) => {
    if (!options?.method) return Response.json({recent: []});
    attempts++;
    if (attempts === 1) return Response.json({message_code: 'medsEntrySaveFailed'}, {status: 503});
    return Response.json({entry: {id: 'e2', name: 'Magnesium', amount: 200, unit: 'mg', takenAt: '2026-12-17T08:05:00.000Z'}}, {status: 201});
  });
  h.open({entry: 'meds'});
  await h.settle();
  await h.type('Name', 'Magnesium');
  await h.type('Amount', '200');
  await h.tap('Save');
  assert.equal(h.sheet().props.open, true);
  assert.equal(h.field('Name').props.value, 'Magnesium');
  assert.equal(h.field('Amount').props.value, '200');
  assert.ok(text(h.tree).includes('Could not save. Your entry is still here.'));
  assert.ok(h.button('Try again'));
  await h.tap('Try again');
  assert.equal(attempts, 2);
  assert.equal(h.sheet().props.open, false);
});

test('editing saves PATCH; deleting removes at once with Undo that re-saves the same entry', async () => {
  const entry = {id: 'e3', name: 'Magnesium', amount: 200, unit: 'mg', takenAt: '2026-12-17T08:05:00.000Z'};
  let deleted = false;
  const h = sheetHarness('en', async (url, options) => {
    if (!options?.method) return Response.json({recent: []});
    if (options.method === 'PATCH') return Response.json({entry: {...entry, name: 'Magnesium glycinate'}});
    if (options.method === 'DELETE') { deleted = true; return new Response(null, {status: 204}); }
    if (options.method === 'POST') return Response.json({entry: {...entry, id: 'e4'}}, {status: 201});
    throw Error('unexpected');
  });
  h.edit(entry);
  await h.settle();
  assert.equal(h.sheet().props.label, 'Edit entry');
  assert.equal(h.field('Name').props.value, 'Magnesium');
  assert.equal(h.field('Amount').props.value, '200');
  assert.ok(h.button('Delete entry'));
  await h.type('Name', 'Magnesium glycinate');
  await h.tap('Save');
  const patch = h.calls.find(call => call.method === 'PATCH');
  assert.equal(patch.url, '/api/meds-vitamins/e3');
  assert.equal(JSON.parse(patch.body).name, 'Magnesium glycinate');
  assert.equal(h.sheet().props.open, false);

  h.edit(entry);
  await h.settle();
  await h.tap('Delete entry');
  assert.equal(deleted, true);
  assert.equal(h.sheet().props.open, false);
  const toast = nodes(h.tree).find(node => node.type === 'undo-toast');
  assert.ok(toast, 'Undo toast shown');
  assert.equal(toast.props.text, 'Entry deleted');
  await Promise.resolve(toast.props.onUndo());
  await h.settle();
  const undoPost = h.calls.filter(call => call.method === 'POST').at(-1);
  assert.ok(undoPost, 'Undo re-saves the entry');
  const body = JSON.parse(undoPost.body);
  assert.deepEqual(body, {name: 'Magnesium', amount: 200, unit: 'mg', taken_at: entry.takenAt});
  assert.ok(h.events.filter(event => event.type === 'meds-changed').length >= 2);
});

test('an expired Undo toast does not come back after the portal host changes or a sheet opens', async () => {
  const entry = {id: 'e7', name: 'Zinc', amount: 10, unit: 'mg', takenAt: '2026-12-17T08:05:00.000Z'};
  const h = sheetHarness('en', async (url, options) => {
    if (!options?.method) return Response.json({recent: []});
    if (options.method === 'DELETE') return new Response(null, {status: 204});
    throw Error('unexpected');
  });
  h.edit(entry);
  await h.settle();
  await h.tap('Delete entry');
  assert.ok(h.toast(), 'Undo toast shown after delete');
  h.advance(3999);
  assert.ok(h.toast(), 'still shown before four seconds');
  h.advance(1);
  assert.equal(h.toast(), undefined, 'cleared once the four seconds pass');
  // The story dialog closes (portal host goes back to null) and the sheet opens again:
  // the expired toast must not be remounted.
  h.open({entry: 'meds'});
  await h.settle();
  assert.equal(h.toast(), undefined, 'expired toast stays gone after host change and reopening');
  // A fresh delete then opening the edit sheet also clears the live toast.
  h.edit(entry);
  await h.settle();
  await h.tap('Delete entry');
  assert.ok(h.toast(), 'second delete shows the toast');
  h.edit(entry);
  await h.settle();
  assert.equal(h.toast(), undefined, 'opening the edit sheet clears the toast');
});

test('a failed delete keeps the sheet open with its line', async () => {
  const entry = {id: 'e5', name: 'Zinc', amount: 10, unit: 'mg', takenAt: '2026-12-17T08:05:00.000Z'};
  const h = sheetHarness('en', async (url, options) => {
    if (!options?.method) return Response.json({recent: []});
    return Response.json({message_code: 'medsEntryDeleteFailed'}, {status: 503});
  });
  h.edit(entry);
  await h.settle();
  await h.tap('Delete entry');
  assert.equal(h.sheet().props.open, true);
  assert.ok(text(h.tree).includes('Could not delete the entry.'));
});

test('the Japanese sheet carries the drawn words', async () => {
  const h = sheetHarness('ja', async (url, options) => {
    if (!options?.method) return Response.json({recent: []});
    return Response.json({entry: {id: 'e6', name: 'マグネシウム', amount: 200, unit: 'mg', takenAt: '2026-12-17T08:05:00.000Z'}}, {status: 201});
  });
  h.open({entry: 'meds'});
  await h.settle();
  assert.equal(h.sheet().props.label, '飲んだ・使ったものを記録');
  const all = text(h.tree);
  assert.ok(all.includes('自分だけが見られます。投稿、「見つける」'.replace('見つける', '見つける')));
  assert.ok(all.includes('カロリーはありません。食事の合計は変わりません。'));
  assert.ok(all.includes('保存'));
});

function renderMedEntries(locale, entries) {
  const dispatched = [];
  const exports = {};
  const context = {
    exports, Response, CustomEvent, Date, console,
    window: {dispatchEvent(event) { dispatched.push(event);}},
    require(name) {
      if (name === 'next-intl') return {useLocale: () => locale, useTranslations: intl(locale).useTranslations};
      if (name === 'react-dom') return {createPortal: node => node};
      if (name === 'react/jsx-runtime') return {jsx: (type, props) => typeof type === 'function' ? type(props) : {type, props}, jsxs: (type, props) => typeof type === 'function' ? type(props) : {type, props}, Fragment};
      if (name === '@/i18n/format') return formats;
      if (name === '@/components/ui/Icon') return {Icon: props => ({type: 'icon', props})};
      if (name === '@/lib/meds/meds') return meds;
      throw Error('Unexpected module ' + name);
    },
  };
  vm.runInNewContext(compile('src/components/MedEntries.tsx'), context);
  const tree = exports.default({entries, zone: 'UTC'});
  return {tree, dispatched};
}

test('Days rows are listed by time with amount and unit, no kcal; an empty day has one box with Add', () => {
  const entries = [
    {id: 'b', name: 'Magnesium', amount: 200, unit: 'mg', takenAt: '2026-12-17T08:05:00.000Z'},
    {id: 'a', name: 'Vitamin D', amount: 1000, unit: 'IU', takenAt: '2026-12-17T07:55:00.000Z'},
  ];
  const {tree} = renderMedEntries('en', entries);
  const rows = nodes(tree).filter(node => node.type === 'button' && node.props['data-med-row']);
  assert.deepEqual(rows.map(row => row.props['data-med-row']), ['a', 'b']);
  assert.match(text(tree), /Vitamin D/);
  assert.match(text(tree), /1,000 IU/);
  assert.match(text(tree), /Magnesium/);
  assert.match(text(tree), /200 mg/);
  assert.doesNotMatch(text(tree), /kcal/);
  const empty = renderMedEntries('en', []);
  assert.ok(text(empty.tree).includes('Nothing logged yet. Add a vitamin, a medicine or an injection.'));
  const add = nodes(empty.tree).find(node => node.type === 'button' && text(node) === 'Add');
  assert.ok(add);
  add.props.onClick();
  assert.equal(empty.dispatched[0].type, 'open-entry');
  assert.equal(empty.dispatched[0].detail.entry, 'meds');
  const ja = renderMedEntries('ja', [{id: 'c', name: 'マグネシウム', amount: 0.5, unit: 'tablet', takenAt: '2026-12-17T08:05:00.000Z'}]);
  assert.match(text(ja.tree), /0\.5 錠/);
  assert.match(text(ja.tree), /薬・サプリ/);
});

function renderStoryPlayer(locale, day) {
  const messages = dict[locale];
  const exports = {};
  const source = compile('src/components/StoryPlayer.tsx');
  const require = name => {
    if (name === 'react') return {useState: initial => [typeof initial === 'function' ? initial() : initial, () => {}], useEffect() {}, useRef: current => ({current}), useSyncExternalStore: (_subscribe, _read, server) => server()};
    if (name === 'react/jsx-runtime') return jsxRuntime;
    if (name === '@/lib/media/photo-retry') return {usePhotoRetry: src => ({src, attempt: 0, retrying: false, failed: false, key: src, onError() {}, onLoad() {}})};
    if (name === 'next-intl') return {useLocale: () => locale, useTranslations: namespace => createTranslator({locale, messages, namespace})};
    if (name === '@/i18n/format') return formats;
    if (name === '@/lib/nutrition/totals') return totals;
    if (name === '@/lib/posts/days') return {dateInZone, shiftDay};
    if (name === '@/lib/posts/day-summary') return {daySummaryView: day => ({key: 'consumedSummary', params: {count: day.posts?.length ?? 0, pending: day.pending ? 'yes' : 'no', unfinished: day.pending ?? 0}, notice: null})};
    if (name === '@/lib/theme/tokens') return {tokens};
    if (name === 'next/link') return {default: 'a'};
    if (name === '@/components/LocalTime') return {useDeviceTimeZone: () => 'UTC'};
    if (name === '@/lib/time/local') return {formatLocalTime: () => ''};
    if (name === '@/lib/intake/intake') return {intakeLine: () => ''};
    if (name === '@/lib/foods/refs') return {tableCredits};
    if (name === '@/components/ResultsCard') return {ResultsCard: () => null};
    if (name === '@/components/ui/Icon') return {Icon: () => null};
    if (name === '@/components/MedEntries') return {default: ({entries}) => React.createElement('div', {'data-med-entries': entries.length})};
    throw Error(name);
  };
  vm.runInNewContext(source, {exports, Date, Intl, require});
  const element = React.createElement(exports.default, {day, zone: 'UTC', onClose() {}, onDay() {}, cell() {}});
  return renderToStaticMarkup(element);
}

test('the open day summary adds the Meds & vitamins line and rows without changing kcal or meal counts', () => {
  const nutrition = {calories: 380, protein_g: 10, carbs_g: 50, fat_g: 12, fibre_g: 4, sugar_g: 5, sodium_mg: 300, micronutrients: []};
  const base = {date: '2026-12-17', totals: totals.sumNutrition([nutrition]), posts: [{id: 'p1', caption: 'Oatmeal', eatenAt: '2026-12-17T08:10:00Z', photoUrl: null, items: [], totals: totals.sumNutrition([nutrition])}], pending: 0, intake: {water: 0, caffeine: 0}};
  const entries = [
    {id: 'a', name: 'Vitamin D', amount: 1000, unit: 'IU', takenAt: '2026-12-17T07:55:00.000Z'},
    {id: 'b', name: 'Magnesium', amount: 200, unit: 'mg', takenAt: '2026-12-17T08:05:00.000Z'},
  ];
  const without = renderStoryPlayer('en', base);
  const withEntries = renderStoryPlayer('en', {...base, entries});
  assert.ok(withEntries.includes('Meds &amp; vitamins: 2'));
  assert.equal(withEntries.includes('Meds &amp; vitamins: 2'), true);
  const mealsBefore = without.match(/1 meal[^<]*/)?.[0] ?? '';
  const mealsAfter = withEntries.match(/1 meal[^<]*/)?.[0] ?? '';
  assert.equal(mealsAfter.split('Meds')[0], mealsBefore.split('Meds')[0], 'meal count line unchanged');
  assert.ok(withEntries.includes('380'));
  assert.equal((withEntries.match(/380/g) ?? []).length, (without.match(/380/g) ?? []).length, 'kcal unchanged');
  // Meds rows are passed to the open-day rows component.
  assert.match(withEntries, /data-med-entries="2"/);
});

test('calendar cells mark days with an entry and the month summary adds the count line', () => {
  const summary = {days: [
    {day: '2026-12-16', posts: 1, pending: 0, ready: true, kcal: 380, meds: 0},
    {day: '2026-12-17', posts: 1, pending: 0, ready: true, kcal: 380, meds: 3},
    {day: '2026-12-18', posts: 0, pending: 0, ready: false, kcal: null, meds: 1},
  ], posted: 2};
  const exports = {};
  vm.runInNewContext(compile('src/components/MonthGrid.tsx'), {
    exports, Date, Intl, console,
    require(name) {
      if (name === 'next-intl') return {useLocale: () => 'en', useTranslations: intl('en').useTranslations};
      if (name === 'react/jsx-runtime') return jsxRuntime;
      if (name === 'react') return {};
      if (name === '@/i18n/days') return {calendarDayValues};
      if (name === '@/i18n/format') return formats;
      if (name === '@/lib/ui/use-desktop') return {useDesktop: () => false};
      if (name === '@/lib/nutrition/totals') return totals;
      if (name === '@/lib/theme/tokens') return {tokens};
      throw Error('Unexpected module ' + name);
    },
  });
  const element = React.createElement(exports.default, {month: '2026-12', summary, today: '2026-12-18', onDay() {}, onOpenDay() {}});
  const html = renderToStaticMarkup(element);
  assert.ok(html.includes('Meds &amp; vitamins: 4'), 'month count line');
  const marks = html.match(/data-meds-mark/g) ?? [];
  assert.equal(marks.length, 2, 'one pill mark on each day with an entry');
  const values = calendarDayValues('en', '2026-12-17', summary.days[1], nutritionTranslator('en'));
  assert.equal(values.hasMeds, 'yes');
  assert.ok(createTranslator({locale: 'en', namespace: 'days', messages: dict.en})('cellSummary', values).includes('meds & vitamins'));
  assert.equal(calendarDayValues('en', '2026-12-16', summary.days[0], nutritionTranslator('en')).hasMeds, 'no');
});

test('the open day (dark story) keeps the entry name readable and the sheet/toast paint inside the story dialog', () => {
  const story=fs.readFileSync('src/components/StoryPlayer.tsx','utf8');
  const meds=fs.readFileSync('src/components/MedEntries.tsx','utf8');
  const sheet=fs.readFileSync('src/components/ui/Sheet.tsx','utf8');
  const sheetHost=fs.readFileSync('src/components/MedsVitaminsSheet.tsx','utf8');
  assert.match(story,/role="dialog" aria-modal="true"/,'the story is a dialog the sheet can portal into');
  assert.match(story,/<MedEntries entries=\{day\.entries\?\?\[\]\} zone=\{zone\} tone="dark"\/>/,'the story asks for the dark tone');
  assert.match(meds,/tone \?\: 'light'\|'dark'|tone\?: 'light'\|'dark'/);
  assert.match(meds,/dark \? 'text-surface' : 'text-text'/,'dark rows use the story text colour');
  assert.match(sheet,/\[role="dialog"\]\[aria-modal="true"\]:not\(\[data-sheet-panel\]\)/,'the sheet excludes its own panel from the portal host');
  assert.match(sheet,/data-sheet-panel=""/);
  assert.match(sheetHost,/createPortal\(element, host\)/,'the Undo toast portals into the dialog host');
});
