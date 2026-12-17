// #1848: a failed meal photo retries the same address after 1 s, 3 s and 8 s,
// showing the empty box while it tries; only the fourth failure shows the line.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import {hookHarness, loadPhotoRetry} from './fixtures/photo-retry.mjs';
import {imageIdentity, retainedImageUrl} from '../src/lib/media/retained-image.ts';
import {PHOTO_RETRY_DELAYS_MS} from '../src/lib/media/photo-retry.ts';

test('the retry delays are 1 s, 3 s and 8 s', () => {
  assert.deepEqual([...PHOTO_RETRY_DELAYS_MS], [1000, 3000, 8000]);
});

test('the hook retries at 1 s, 3 s and 8 s, then fails; a load clears the failure; a changed address cancels pending retries', () => {
  const h = hookHarness();
  let state = h.render('/photo.webp');
  assert.equal(state.retrying, false); assert.equal(state.failed, false); assert.equal(state.attempt, 0); assert.equal(h.pending(), 0);
  // First failure: waiting 1 s, key changes for the next try.
  state.onError(); state = h.render('/photo.webp');
  assert.equal(state.retrying, true); assert.equal(state.failed, false); assert.deepEqual(h.delays(), [1000]);
  h.fire(1000); state = h.render('/photo.webp');
  assert.equal(state.retrying, false); assert.equal(state.attempt, 1); assert.equal(state.key, '/photo.webp#1');
  // Second failure: waiting 3 s.
  state.onError(); state = h.render('/photo.webp');
  assert.equal(state.retrying, true); assert.deepEqual(h.delays(), [3000]);
  h.fire(3000); state = h.render('/photo.webp');
  assert.equal(state.attempt, 2); assert.equal(state.retrying, false);
  // Third failure: waiting 8 s.
  state.onError(); state = h.render('/photo.webp');
  assert.equal(state.retrying, true); assert.deepEqual(h.delays(), [8000]);
  h.fire(8000); state = h.render('/photo.webp');
  assert.equal(state.attempt, 3); assert.equal(state.retrying, false);
  // Fourth failure: the last try failed, no more timers, the line shows.
  state.onError(); state = h.render('/photo.webp');
  assert.equal(state.failed, true); assert.equal(state.retrying, false); assert.equal(h.pending(), 0);
  // A later load clears the line and keeps the loaded key (no remount).
  state.onLoad(); state = h.render('/photo.webp');
  assert.equal(state.failed, false); assert.equal(state.key, '/photo.webp#3');
  // A changed address starts fresh and cancels a pending retry.
  state.onError(); state = h.render('/photo.webp');
  assert.equal(h.pending(), 1);
  state = h.render('/other.webp');
  assert.equal(h.pending(), 0, 'pending retry for the old address is cancelled');
  assert.equal(state.attempt, 0); assert.equal(state.retrying, false); assert.equal(state.failed, false); assert.equal(state.key, '/other.webp#0');
});

const source = readFileSync('src/components/Carousel.tsx', 'utf8');
const ast = ts.createSourceFile('Carousel.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const fn = ast.statements.find(n => ts.isFunctionDeclaration(n) && n.name?.text === 'MealPhoto');
const code = ts.transpileModule(fn.getText(ast) + '\nexports.view=MealPhoto;', {compilerOptions: {module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022}}).outputText;

function photoFixture({upgrade = () => new Promise(() => {})} = {}) {
  const slots = [], effects = [], timers = new Map();
  let cursor = 0, nextTimer = 0, tree;
  const hooks = {
    useState(initial) { const i = cursor++; if (!(i in slots)) slots[i] = typeof initial === 'function' ? initial() : initial; return [slots[i], value => { slots[i] = typeof value === 'function' ? value(slots[i]) : value; }]; },
    useRef(initial) { const i = cursor++; return slots[i] ??= {current: initial}; },
    useEffect(run, deps) { const i = cursor++, old = slots[i]; if (!old || !deps || deps.some((value, index) => !Object.is(value, old.deps?.[index]))) { old?.cleanup?.(); slots[i] = {deps, cleanup: undefined}; effects.push(() => { slots[i].cleanup = run(); }); } },
    useCallback(fn) { return fn; },
  };
  const usePhotoRetry = loadPhotoRetry(hooks, {
    setTimeout(run, ms) { const id = ++nextTimer; timers.set(id, {run, ms}); return id; },
    clearTimeout(id) { timers.delete(id); },
  });
  const jsx = (type, props) => { if (type === 'img' && props.ref) props.ref.current ??= {}; return {type, props}; };
  const exports = {};
  vm.runInNewContext(code, {exports, AbortController, require: name => {
    if (name === 'react/jsx-runtime') return {jsx, jsxs: jsx, Fragment: 'fragment'};
    throw Error('Unexpected dependency ' + name);
  },
  useState: hooks.useState, useRef: hooks.useRef, useEffect: hooks.useEffect, useCallback: hooks.useCallback, usePhotoRetry,
  useTranslations: () => key => key, imageIdentity, retainedImageUrl, registerFirstPhoto: () => {}, finishFirstPhoto: () => {},
  firstPhotoUpgrade: upgrade, firstPhotoSources: url => ({src: url.replace('_1080', '_320'), srcSet: url}), feedPhotoSrcSet: url => url, FEED_PHOTO_SIZES: '100vw', observeNearViewport: () => () => {}});
  const render = (url) => { cursor = 0; tree = exports.view({url, priority: true, alt: 'Meal'}); while (effects.length) effects.shift()(); return tree; };
  const parts = () => { const children = tree.props.children.flat(Infinity).filter(Boolean); return {img: children.find(child => child?.type === 'img'), box: children.find(child => child?.type === 'div' && child.props?.['aria-hidden'] === 'true'), status: children.find(child => child?.props?.role === 'status')}; };
  return {
    render, parts,
    fire(ms) { const entries = [...timers.entries()]; assert.equal(entries.length, 1, 'one pending retry timer'); assert.equal(entries[0][1].ms, ms, 'retry delay'); timers.delete(entries[0][0]); entries[0][1].run(); },
    pending: () => timers.size,
  };
}

test('MealPhoto: one failed load then a good one shows the photo and no error line', () => {
  const f = photoFixture();
  f.render('/photo_1080.webp');
  let {img, box, status} = f.parts();
  assert.ok(img, 'photo shown'); assert.equal(status, undefined);
  img.props.onError();
  f.render('/photo_1080.webp');
  ({img, box, status} = f.parts());
  assert.equal(img, undefined, 'the broken image is hidden while retrying');
  assert.ok(box, 'the empty photo box shows while retrying');
  assert.equal(status, undefined, 'no error line yet');
  assert.equal(f.pending(), 1, 'retry scheduled');
  f.fire(1000);
  f.render('/photo_1080.webp');
  ({img, box, status} = f.parts());
  assert.ok(img, 'the same address is requested again');
  assert.equal(img.props.src, '/photo_320.webp', 'same address retried');
  img.props.onLoad();
  f.render('/photo_1080.webp');
  ({img, status} = f.parts());
  assert.ok(img); assert.equal(status, undefined, 'a good load clears the error');
  assert.equal(f.pending(), 0);
});

test('MealPhoto: four failures show the error line only after the last try at 1 s, 3 s and 8 s', () => {
  const f = photoFixture();
  f.render('/photo_1080.webp');
  f.parts().img.props.onError(); f.render('/photo_1080.webp');
  assert.equal(f.parts().status, undefined);
  f.fire(1000); f.render('/photo_1080.webp');
  f.parts().img.props.onError(); f.render('/photo_1080.webp');
  assert.equal(f.parts().status, undefined);
  f.fire(3000); f.render('/photo_1080.webp');
  f.parts().img.props.onError(); f.render('/photo_1080.webp');
  assert.equal(f.parts().status, undefined);
  f.fire(8000); f.render('/photo_1080.webp');
  f.parts().img.props.onError(); f.render('/photo_1080.webp');
  const {img, status} = f.parts();
  assert.equal(img, undefined, 'no broken image mark after the last failure');
  assert.equal(status.props.children, 'mealPhotoFailed', "today's line");
  assert.equal(f.pending(), 0, 'no further retries');
});

test('MealPhoto: a changed address cancels the pending retry and loads the new address at once', () => {
  const f = photoFixture();
  f.render('/first_1080.webp');
  f.parts().img.props.onError(); f.render('/first_1080.webp');
  assert.equal(f.pending(), 1);
  f.render('/second_1080.webp');
  const {img, box, status} = f.parts();
  assert.equal(f.pending(), 0, 'the old address retry was cancelled');
  assert.ok(img, 'the new address renders immediately');
  assert.equal(img.props.src, '/second_320.webp');
  assert.equal(box, undefined); assert.equal(status, undefined);
});

test('MealPhoto: a rejected sharper-photo upgrade shows no line over the retrying empty box, and the upgrade runs again on the retry', async () => {
  let calls = 0;
  const f = photoFixture({upgrade: () => { calls++; return calls === 1 ? Promise.reject(new Error('upgrade failed')) : new Promise(() => {}); }});
  const turn = () => new Promise(resolve => setImmediate(resolve));
  f.render('/photo_1080.webp');
  assert.equal(calls, 1);
  await turn(); // the first upgrade rejects
  f.render('/photo_1080.webp');
  assert.equal(f.parts().status.props.children, 'sharperPhotoFailed', 'a failed upgrade on a shown photo still reports itself');
  // The soft photo then fails: the retry wait shows the empty box and no line.
  f.parts().img.props.onError(); f.render('/photo_1080.webp');
  assert.ok(f.parts().box, 'empty box while retrying');
  assert.equal(f.parts().status, undefined, 'no sharper-photo line while the photo is retrying');
  f.fire(1000); f.render('/photo_1080.webp');
  assert.ok(f.parts().img, 'the same address is tried again');
  assert.equal(f.parts().status, undefined, 'no sharper-photo line while the retry try is in flight');
  assert.equal(calls, 2, 'the sharper upgrade runs again for the retry attempt');
  f.parts().img.props.onLoad(); f.render('/photo_1080.webp');
  assert.equal(f.parts().status, undefined, 'a good load leaves no line');
});
