// #1920 (Round 107 §4-§6): waiting days on Home and the day page.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import {createClient} from '@supabase/supabase-js';
import {englishIntl} from './fixtures/english-intl.mjs';
import * as readingFormat from '../src/i18n/format.ts';
import {dayTotalFromMeals, getDayTotals, getMonthSummary, getDays} from '../src/lib/posts/days.ts';
import {dayWaitCause, fdcWaitCause, FDC_OUTAGE_WAITING, FDC_RATE_LIMITED} from '../src/lib/posts/fdc-wait.ts';
import {postWaitingView} from '../src/lib/posts/post-waiting.ts';
import {daySummaryView} from '../src/lib/posts/day-summary.ts';
import {sumNutrition} from '../src/lib/nutrition/totals.ts';
import * as days from '../src/lib/posts/days.ts';
import * as nutrition from '../src/lib/nutrition/totals.ts';
import * as intake from '../src/lib/intake/intake.ts';
import * as displayErrors from '../src/i18n/display-error.ts';
import * as cancellationModule from '../src/lib/cancellation.ts';
import {tokens} from '../src/lib/theme/tokens.ts';

const readyMeal = (id, calories, eatenAt = '2026-10-31T12:00:00Z') => ({id, eatenAt, items: [{name: id, calories}]});
const nutritionRow = calories => ({calories, protein_g: 5, carbs_g: 10, fat_g: 4, fibre_g: 0, sugar_g: 0, sodium_mg: 0, micronutrients: []});

test('the cause rule: down, busy or none; a day is down if any waiting meal is down', () => {
  assert.equal(fdcWaitCause(FDC_OUTAGE_WAITING), 'down');
  assert.equal(fdcWaitCause(FDC_RATE_LIMITED), 'busy');
  assert.equal(fdcWaitCause(null), null);
  assert.equal(fdcWaitCause('fdc: unavailable'), null);
  assert.equal(dayWaitCause([null, 'busy']), 'busy');
  assert.equal(dayWaitCause(['busy', 'down']), 'down');
  assert.equal(dayWaitCause([null, null]), null);
  assert.equal(dayWaitCause([]), null);
});

test('dayTotalFromMeals carries pending and cause: all waiting, mixed, none', () => {
  const ready = [readyMeal('rice', 640)];
  const allWaiting = dayTotalFromMeals('2026-10-31', [], [{cause: 'down'}, {cause: 'down'}]);
  assert.equal(allWaiting.ready, false);
  assert.equal(allWaiting.pending, 2);
  assert.equal(allWaiting.cause, 'down');
  const mixed = dayTotalFromMeals('2026-10-31', ready, [{cause: 'busy'}]);
  assert.equal(mixed.ready, true);
  assert.equal(mixed.kcal, 640);
  assert.equal(mixed.pending, 1);
  assert.equal(mixed.cause, 'busy');
  const none = dayTotalFromMeals('2026-10-31', ready);
  assert.equal(none.ready, true);
  assert.equal(none.kcal, 640);
  assert.equal(none.pending, 0);
  assert.equal(none.cause, null);
  const precedence = dayTotalFromMeals('2026-10-31', ready, [{cause: 'busy'}, {cause: 'down'}]);
  assert.equal(precedence.cause, 'down');
});

test('getDayTotals and getMonthSummary read every logged status and carry pending and cause', async () => {
  const posts = [
    {id: 'ready', status: 'ready', fail_reason: null, eaten_at: '2026-10-31T12:00:00Z', caption: 'Rice', post_media: [], current_post_items: [{id: 'i', name: 'Rice', portion_grams: 100, item_nutrition: [nutritionRow(640)]}]},
    {id: 'down', status: 'processing', fail_reason: FDC_OUTAGE_WAITING, eaten_at: '2026-10-31T13:00:00Z', caption: 'Soup', post_media: [], current_post_items: []},
    {id: 'busy', status: 'processing', fail_reason: FDC_RATE_LIMITED, eaten_at: '2026-10-31T14:00:00Z', caption: 'Toast', post_media: [], current_post_items: []},
    {id: 'asked', status: 'needs_input', fail_reason: null, eaten_at: '2026-10-30T12:00:00Z', caption: 'Curry', post_media: [], current_post_items: []},
    {id: 'busy2', status: 'queued', fail_reason: FDC_RATE_LIMITED, eaten_at: '2026-10-29T12:00:00Z', caption: 'Egg', post_media: [], current_post_items: []},
  ];
  const db = createClient('https://fixture.invalid', 'fixture', {global: {fetch: async input => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    return Response.json(url.pathname.endsWith('/posts') ? posts : []);
  }}});
  const [mixed] = await getDayTotals(db, 'u', 'UTC', ['2026-10-31']);
  assert.equal(mixed.ready, true);
  assert.equal(mixed.kcal, 640);
  assert.equal(mixed.pending, 2);
  assert.equal(mixed.cause, 'down', 'down outranks busy');
  const totals = await getDayTotals(db, 'u', 'UTC', ['2026-10-30', '2026-10-29']);
  assert.deepEqual(totals.map(day => [day.day, day.ready, day.pending, day.cause]), [
    ['2026-10-29', false, 1, 'busy'],
    ['2026-10-30', false, 1, null],
  ]);
  const month = await getMonthSummary(db, 'u', 'UTC', '2026-10');
  const byDay = Object.fromEntries(month.days.map(day => [day.day, day]));
  assert.equal(byDay['2026-10-31'].pending, 2);
  assert.equal(byDay['2026-10-31'].cause, 'down');
  assert.equal(byDay['2026-10-30'].cause, null);
  assert.equal(byDay['2026-10-29'].cause, 'busy');
  const [day] = await getDays(db, 'u', 'UTC', '2026-10-31', '2026-10-31');
  assert.equal(day.pending, 2);
  assert.equal(day.cause, 'down');
  assert.deepEqual(day.waiting.map(meal => [meal.name, meal.cause]), [['Soup', 'down'], ['Toast', 'busy']]);
});

test('PostWaitingStatus lines: down, busy, ordinary wait', () => {
  assert.deepEqual(postWaitingView(FDC_OUTAGE_WAITING), {message: 'databaseOutage', workingOut: false, traffic: false});
  assert.deepEqual(postWaitingView(FDC_RATE_LIMITED), {message: 'databaseBusy', workingOut: true, traffic: false});
  assert.deepEqual(postWaitingView(null), {message: null, workingOut: true, traffic: true});
  assert.deepEqual(postWaitingView('fdc: unavailable'), {message: null, workingOut: true, traffic: true});
  const source = readFileSync(new URL('../src/components/PostWaitingStatus.tsx', import.meta.url), 'utf8');
  assert.match(source, /t\(view\.message\)/);
  assert.match(source, /t\(again\?'workingOutNew':'workingOutNutrition'\)/);
  assert.match(source, /t\('processingTraffic'/);
  const card = readFileSync(new URL('../src/components/PostCard.tsx', import.meta.url), 'utf8');
  assert.match(card, /<MealWaiting failReason=\{post\.fail_reason\}/);
  const waiting = readFileSync(new URL('../src/components/MealWaiting.tsx', import.meta.url), 'utf8');
  assert.match(waiting, /<PostWaitingStatus failReason=.*traffic=\{traffic\}\/>/);
  const messages = JSON.parse(readFileSync(new URL('../messages/en.json', import.meta.url), 'utf8'));
  assert.equal(messages.post.databaseOutage, "The USDA food database is down. This meal will finish when it's back.");
  assert.equal(messages.post.databaseBusy, 'The USDA food database is busy. Retrying automatically.');
  assert.equal(messages.post.workingOutNutrition, 'Working out the nutrition…');
});

const jsx = (type, props) => ({type, props});
function renderComponent(file, mocks, props) {
  const code = ts.transpileModule(readFileSync(new URL(`../src/components/${file}.tsx`, import.meta.url), 'utf8'), {compilerOptions: {module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022}}).outputText;
  const exports = {}, events = new EventTarget(), effects = [], slots = []; let cursor = 0;
  vm.runInNewContext(code, {exports, Date, Intl, Boolean, Array, CustomEvent, window: events, document: {cookie: ''}, fetch: async () => { throw Error('no network'); },
    require(name) {
      if (name === '@/lib/cancellation') return cancellationModule;
      if (name === 'next-intl') return englishIntl;
      if (name === '@/i18n/format') return readingFormat;
      if (name === 'react') return {useState: initial => { const slot = cursor++; if (!(slot in slots)) slots[slot] = initial; return [slots[slot], value => { slots[slot] = typeof value === 'function' ? value(slots[slot]) : value; }]; }, useEffect: run => effects.push(run), useRef: initial => ({current: initial}), useCallback: fn => fn, useSyncExternalStore: (_s, _r, server) => server()};
      if (name === 'react/jsx-runtime') return {jsx, jsxs: jsx, Fragment: 'fragment'};
      if (name === 'next/navigation') return {useRouter: () => ({refresh() {}})};
      if (name === 'next/link') return {default: 'a'};
      if (name === '@/lib/posts/days') return {...days, ...mocks.days};
      if (name === '@/lib/nutrition/totals') return nutrition;
      if (name === '@/lib/intake/intake') return intake;
      if (name === '@/lib/posts/bubble') return {bubbleLinkClass: has => has ? 'has-post' : 'empty'};
      if (name === '@/components/ui/Icon') return {Icon: 'icon'};
      if (name === '@/lib/posts/fdc-wait') return {dayWaitCause, fdcWaitCause, FDC_OUTAGE_WAITING, FDC_RATE_LIMITED};
      if (name === '@/lib/posts/day-summary') return {daySummaryView};
      if (name === '@/lib/theme/tokens') return {tokens};
      if (name === '@/i18n/display-error') return displayErrors;
      if (name === '@/lib/ui/use-desktop') return {useDesktop: () => Boolean(mocks.desktop)};
      if (name === '@/components/LocalTime') return {useDeviceTimeZone: () => 'UTC'};
      if (name === '@/lib/time/local') return {formatLocalTime: () => '12:00 PM'};
      if (name === '@/components/StoryPlayer') return {__esModule: true, default: 'StoryPlayer', dayPostName: post => post.caption};
      if (name === '@/components/MonthGrid') return {default: 'MonthGrid', monthName: () => ''};
      if (name === 'next/link' || name.startsWith('@/components/')) return {__esModule: true, default: name, Icon: 'Icon', TopBar: 'TopBar', ResultsCard: 'ResultsCard'};
      throw Error(name);
    }});
  cursor = 0; return exports.default(props);
}
function nodes(tree) { if (!tree || typeof tree !== 'object') return []; if (Array.isArray(tree)) return tree.flatMap(nodes); return [tree, ...nodes(tree.props?.children)]; }
function text(tree) { if (tree == null || typeof tree === 'boolean') return ''; if (Array.isArray(tree)) return tree.map(text).join(' '); return typeof tree === 'object' ? text(tree.props?.children) : String(tree); }
function ring(props) {
  return renderComponent('DayRings', {days: {shiftDay: days.shiftDay, withZone: days.withZone}}, {ownerId: 'owner', days: [], totals: [], today: '2026-12-21', zone: 'UTC', zoneKnown: true, ...props});
}

test('DayRings: an all-waiting day is a dashed ring with dots, a clock, a link and the waiting label', () => {
  const tree = ring({totals: [{day: '2026-12-20', ready: false, kcal: 0, pending: 9, cause: 'down'}], days: [{date: '2026-12-20'}]});
  const html = JSON.stringify(tree);
  assert.match(html, /···/);
  assert.match(html, /border-dashed/);
  assert.ok(nodes(tree).some(node => node.type === 'icon' && node.props?.name === 'clock'), 'clock badge');
  const link = nodes(tree).find(node => node.type === 'a');
  assert.equal(link?.props?.href, '/days/2026-12-20?tz=UTC');
  assert.equal(link?.props?.['aria-label'], 'Sun 20, waiting for the food database');
  assert.match(text(tree), /The USDA food database is down\. Some days will fill in when it is back\./);
  const note = nodes(tree).find(node => node.type === 'p' && text(node).includes('USDA food database is down'));
  assert.match(note?.props?.className ?? '', /desktop:hidden/, 'the note stays hidden on desktop like the rings row');
});

test('DayRings: a mixed day shows the finished total plus + and the waiting count', () => {
  const tree = ring({totals: [{day: '2026-12-20', ready: true, kcal: 1240, pending: 2, cause: 'busy'}], days: [{date: '2026-12-20'}]});
  assert.match(JSON.stringify(tree), /1,240\+/);
  const link = nodes(tree).find(node => node.type === 'a');
  assert.equal(link?.props?.['aria-label'], 'Sun 20, 1,240 kcal consumed, 2 meals waiting');
  assert.match(text(tree), /The food database is busy\. Some days are still being worked out\./);
  assert.ok(!text(tree).includes('USDA food database is down'));
});

test('DayRings: Today follows the same rule and keeps the plus badge beside the clock', () => {
  const tree = ring({totals: [{day: '2026-12-21', ready: true, kcal: 1240, pending: 1, cause: 'busy'}], days: [{date: '2026-12-21'}]});
  assert.match(JSON.stringify(tree), /1,240\+/);
  const button = nodes(tree).find(node => node.type === 'button');
  assert.equal(button?.props?.['aria-label'], 'Photograph a meal today');
  const icons = nodes(tree).filter(node => node.type === 'icon').map(node => node.props?.name);
  assert.ok(icons.includes('clock') && icons.includes('plus'), 'clock and plus badges both shown');
  const todayOnly = ring({totals: [{day: '2026-12-21', ready: false, kcal: 0, pending: 3, cause: 'down'}], days: [{date: '2026-12-21'}]});
  assert.match(JSON.stringify(todayOnly), /···/);
});

test('DayRings: empty and finished days are unchanged; no cause shows no note', () => {
  const empty = ring({totals: [{day: '2026-12-20', ready: false, kcal: 0}], days: []});
  assert.doesNotMatch(text(empty), /food database|Some days/);
  assert.ok(!nodes(empty).some(node => node.type === 'icon' && node.props?.name === 'clock'));
  assert.match(JSON.stringify(empty), /Sun 20, no meals/);
  const finished = ring({totals: [{day: '2026-12-20', ready: true, kcal: 600}], days: [{date: '2026-12-20'}]});
  assert.match(JSON.stringify(finished), /"600"/);
  assert.doesNotMatch(JSON.stringify(finished), /···|\+/);
  const unknown = ring({totals: [{day: '2026-12-20', ready: true, kcal: null, pending: 1, cause: 'busy'}], days: [{date: '2026-12-20'}]});
  assert.match(JSON.stringify(unknown), /Sun 20, 1 meal waiting/);
  assert.doesNotMatch(JSON.stringify(unknown), /unavailable kcal consumed/);
  const ordinary = ring({totals: [{day: '2026-12-20', ready: false, kcal: 0, pending: 2, cause: null}], days: [{date: '2026-12-20'}]});
  assert.match(JSON.stringify(ordinary), /···/);
  assert.match(JSON.stringify(ordinary), /Sun 20, 2 meals not finished/);
  assert.doesNotMatch(text(ordinary), /food database|Some days/);
});

test('the day summary and notice copy follow the waiting state', () => {
  const ready = [{id: 'a'}, {id: 'b'}, {id: 'c'}];
  assert.deepEqual(daySummaryView({posts: ready, pending: 1, cause: 'down'}), {key: 'consumedSoFarSummary', params: {count: 3, waiting: 1}, notice: {key: 'dayOutageDown', count: 1}});
  assert.deepEqual(daySummaryView({posts: [], pending: 2, cause: 'down'}), {key: 'waitingDatabaseSummary', params: {count: 2}, notice: {key: 'dayOutageDown', count: 2}});
  assert.deepEqual(daySummaryView({posts: [], pending: 2, cause: 'busy'}), {key: 'waitingDatabaseSummary', params: {count: 2}, notice: {key: 'dayOutageBusy', count: 2}});
  assert.deepEqual(daySummaryView({posts: ready, pending: 0, cause: null}), {key: 'consumedSummary', params: {count: 3, pending: 'no', unfinished: 0}, notice: null});
  assert.deepEqual(daySummaryView({posts: [], pending: 1, cause: null}), {key: 'consumedSummary', params: {count: 0, pending: 'yes', unfinished: 1}, notice: null});
  const messages = JSON.parse(readFileSync(new URL('../messages/en.json', import.meta.url), 'utf8'));
  assert.equal(messages.days.consumedSoFarSummary, 'Consumed so far: {kcal} kcal · {count, plural, one {1 meal} other {{count} meals}}, {waiting} waiting');
  assert.equal(messages.days.waitingDatabaseSummary, 'Waiting for the food database · {count, plural, one {1 meal} other {{count} meals}}');
  assert.equal(messages.days.dayOutageDown, "The USDA food database is down. {count, plural, one {1 meal} other {{count} meals}} will finish when it's back.");
  assert.equal(messages.days.dayOutageBusy, 'The food database is busy. {count, plural, =1 {This meal} other {These meals}} will finish soon.');
  assert.equal(messages.days.waitingRowLabel, 'Waiting');
});

test('DaysView shows a waiting day summary, notice and waiting rows, and no empty story on phone', () => {
  const day = {date: '2026-12-20', posts: [], totals: sumNutrition([]), intake: null, pending: 2, cause: 'down', waiting: [
    {id: 'w1', name: 'Soup', eatenAt: '2026-12-20T12:00:00Z', cause: 'down'},
    {id: 'w2', name: '', eatenAt: '2026-12-20T13:00:00Z', cause: 'down'},
  ]};
  const summary = {days: [{day: '2026-12-20', posts: 0, pending: 2, cause: 'down', ready: false, kcal: null}], posted: 1};
  const tree = renderComponent('DaysView', {desktop: false, days: {}}, {initialMonths: {'2026-12': summary}, earliest: '2026-12-01', today: '2026-12-21', zone: 'UTC', initialDay: day});
  const body = text(tree);
  assert.match(body, /Waiting for the food database · 2 meals/);
  assert.match(body, /The USDA food database is down\. 2 meals will finish when it's back\./);
  assert.match(body, /Soup/);
  assert.match(body, /Meal/);
  assert.match(body, /Waiting/);
  assert.ok(!nodes(tree).some(node => node.type === '@/components/StoryPlayer'), 'no empty story for an all-waiting day');
  const mixedTotals = sumNutrition([{name: 'Rice', calories: 640, protein_g: 0, carbs_g: 0, fat_g: 0, fibre_g: 0, sugar_g: 0, sodium_mg: 0}]);
  const mixed = {...day, totals: mixedTotals, posts: [{id: 'r1', caption: 'Rice', items: [], totals: mixedTotals, eatenAt: '2026-12-20T11:00:00Z', photoUrl: null}], pending: 1, cause: 'busy', waiting: [{id: 'w1', name: 'Soup', eatenAt: '2026-12-20T12:00:00Z', cause: 'busy'}]};
  const desktopTree = renderComponent('DesktopDays', {desktop: true, days: {}}, {months: {'2026-12': summary}, today: '2026-12-21', earliest: '2026-12-01', selected: '2026-12-20', active: mixed, zone: 'UTC', onDay() {}, onOpen() {}, onMonth: async () => {}});
  const desktopText = text(desktopTree);
  assert.match(desktopText, /Consumed so far: 640 kcal · 1 meal, 1 waiting/);
  assert.match(desktopText, /The food database is busy\. This meal will finish soon\./);
  assert.match(desktopText, /Waiting/);
  let opened = 0;
  const waitingTree = renderComponent('DesktopDays', {desktop: true, days: {}}, {months: {'2026-12': summary}, today: '2026-12-21', earliest: '2026-12-01', selected: '2026-12-20', active: day, zone: 'UTC', onDay() {}, onOpen() { opened++; }, onMonth: async () => {}});
  assert.ok(!nodes(waitingTree).some(node => node.type === 'button' && text(node).includes('Open the day')), 'no story button on an all-waiting day');
  const keyHandler = nodes(waitingTree).find(node => typeof node.props?.onKeyDownCapture === 'function')?.props.onKeyDownCapture;
  keyHandler?.({ key: 'Enter', defaultPrevented: false, metaKey: false, ctrlKey: false, altKey: false, target: { closest: selector => selector === '[data-month]' ? {} : null }, preventDefault() {}, stopPropagation() {} });
  assert.equal(opened, 0, 'Enter cannot open an empty story on an all-waiting day');
});
