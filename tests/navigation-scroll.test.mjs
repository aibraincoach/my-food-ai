import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {navigationScrollState, navigationScrollTracker, navigationScrollTop, isActiveNav, compactFor, resetActiveNavigation} from '../src/lib/ui/navigation-scroll.ts';

test('mobile bar compacts after 24 pixels and expands at the first upward movement', () => {
  const start = {top: 0, downFrom: 0, compact: false};
  const before = navigationScrollState(navigationScrollState(start, 11), 23);
  assert.equal(before.compact, false);
  const compact = navigationScrollState(before, 24);
  assert.equal(compact.compact, true);
  const lower = navigationScrollState(compact, 90);
  const up = navigationScrollState(lower, 89);
  assert.equal(up.compact, false);
  assert.equal(navigationScrollState(up, 112).compact, false);
  assert.equal(navigationScrollState(up, 113).compact, true);
  assert.equal(navigationScrollState(lower, 0).compact, false);
});

test('the desktop rail keeps the drawn shortcuts N, D, / and ? beside Profile', () => {
  const sidebar = readFileSync(new URL('../src/components/Sidebar.tsx', import.meta.url), 'utf8');
  for (const key of ["toLowerCase()==='n'", "toLowerCase()==='d'", "event.key==='?'", "event.key==='/'"]) assert.ok(sidebar.includes(key), key);
});

test('one active-tab rule for the bar and the rail: a section and its sub-pages, never a lookalike path', () => {
  assert.equal(isActiveNav('/', '/'), true);
  assert.equal(isActiveNav('/', '/days'), false);
  assert.equal(isActiveNav('/profile', '/profile'), true);
  assert.equal(isActiveNav('/profile', '/profile/edit'), true);
  assert.equal(isActiveNav('/profile', '/profiles'), false);
  assert.equal(isActiveNav('/discover', '/search'), true);
  assert.equal(isActiveNav('/discover', '/discovery'), false);
  assert.equal(isActiveNav('/discover', null), false);
});

test('the bar is compact only for the path that compacted it, never for a missing pathname', () => {
  assert.equal(compactFor('/days', '/days'), true);
  assert.equal(compactFor('/days', '/search'), false);
  assert.equal(compactFor(null, null), false);
});

test('a reset tracker starts expanded and needs a fresh 24 pixels down to compact again', () => {
  const tracker = navigationScrollTracker();
  tracker.reset(0);
  assert.equal(tracker.scroll(30), true);
  // Same-tab tap or a return to the path while already scrolled.
  tracker.reset(500);
  assert.equal(tracker.scroll(510), null, 'still expanded, no flip');
  assert.equal(tracker.scroll(524), true, 'compacts after 24 px from the reset point');
  assert.equal(tracker.scroll(523), false, 'expands on the first upward pixel');
});


test('rubber-band scroll at either page edge does not flip the navigation state', t => {
  const window = {scrollY: 0};
  const root = {scrollHeight: 1844, clientHeight: 844};
  const previousWindow = globalThis.window;
  const previousDocument = globalThis.document;
  t.after(() => {
    if (previousWindow === undefined) delete globalThis.window;
    else globalThis.window = previousWindow;
    if (previousDocument === undefined) delete globalThis.document;
    else globalThis.document = previousDocument;
  });
  globalThis.window = window;
  globalThis.document = {scrollingElement: root};
  const tracker = navigationScrollTracker();
  const scroll = top => {
    window.scrollY = top;
    return tracker.scroll(navigationScrollTop());
  };

  assert.equal(scroll(-25), null);
  assert.equal(scroll(1), null);
  assert.equal(scroll(24), true);
  assert.equal(scroll(1000), null);
  assert.equal(scroll(1030), null);
  assert.equal(scroll(1000), null);
  assert.equal(scroll(999), false);
});

test('current-tab reset scrolls to the top and respects reduced motion', t => {
  const calls = [];
  const previousWindow = globalThis.window;
  const previousMatchMedia = globalThis.matchMedia;
  t.after(() => {
    if (previousWindow === undefined) delete globalThis.window;
    else globalThis.window = previousWindow;
    if (previousMatchMedia === undefined) delete globalThis.matchMedia;
    else globalThis.matchMedia = previousMatchMedia;
  });
  globalThis.window = {
    dispatchEvent: event => calls.push(event.type),
    scrollTo: options => calls.push(options),
  };
  globalThis.matchMedia = query => ({matches: query === '(prefers-reduced-motion: reduce)'});
  resetActiveNavigation('/');
  assert.deepEqual(calls, ['home-reset', {top: 0, behavior: 'instant'}]);
  globalThis.matchMedia = () => ({matches:false});
  resetActiveNavigation('/discover');
  assert.deepEqual(calls.at(-1), {top: 0, behavior: 'smooth'});
  assert.equal(calls.filter(call => call === 'home-reset').length, 1);
});
