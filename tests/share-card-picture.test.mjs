// node --import ./scripts/lib/server-only.mjs --import tsx --test tests/share-card-picture.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import {createTranslator} from 'next-intl';
import {ResultsCard} from '../src/components/ResultsCard.tsx';
import {cardTranslators} from './fixtures/card-translators.mjs';

const source = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const transpile = path => {
  const raw = source(path);
  if (path.endsWith('.tsx')) {
    const parsed = ts.createSourceFile(path, raw, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    assert.equal(parsed.parseDiagnostics.length, 0, `${path} must parse as valid TSX`);
  }
  return ts.transpileModule(raw, {compilerOptions: {module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022}}).outputText;
};
const componentCode = transpile('src/components/ShareCardPicture.tsx');
const helperCode = transpile('src/lib/sharing/share-card.ts');
const PNG = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13]);
const pngResponse = () => new Response(PNG, {status: 200, headers: {'Content-Type': 'image/png'}});
const postId = '11111111-1111-4111-8111-111111111111';

function loadHelpers() {
  const exports = {};
  const blobUrls = [], revoked = [], anchors = [], appended = [], timers = [];
  const URLStub = {
    createObjectURL(blob) { const url = `blob:fixture/${blobUrls.length + 1}`; blobUrls.push({url, blob}); return url; },
    revokeObjectURL(url) { revoked.push(url); },
  };
  const documentStub = {
    createElement(tag) {
      assert.equal(tag, 'a');
      const anchor = {tagName: 'a', href: '', download: '', click() { anchors.push({href: anchor.href, download: anchor.download}); }, remove() { anchor.removed = true; }};
      return anchor;
    },
    body: {appendChild(node) { appended.push(node); }},
  };
  const setTimeoutStub = (fn, ms) => { timers.push({fn, ms}); return timers.length; };
  vm.runInNewContext(helperCode, {exports, URL: URLStub, document: documentStub, setTimeout: setTimeoutStub, Promise, Error});
  return {exports, blobUrls, revoked, anchors, appended, timers, runTimers() { for (const timer of timers.splice(0)) timer.fn(); }};
}

function fixture(locale, initialProps = {}, {fileCapable = true, shareImpl, fetchImpl, canShareImpl, noCanShare = false} = {}) {
  const helpers = loadHelpers();
  const messages = JSON.parse(readFileSync(new URL(`../messages/${locale}.json`, import.meta.url), 'utf8'));
  const t = createTranslator({locale, messages, namespace: 'post.share', onError: error => { throw error; }});
  let index = 0, dirty = false, tree = null;
  let props = {postId, owner: true, mealKey: 'meal-1', ...initialProps};
  const state = [], effectSlots = [], pendingEffects = [], navigatorCalls = [], canShareCalls = [], fetchCalls = [], timers = [];
  const same = (a, b) => a && b && a.length === b.length && a.every((value, i) => Object.is(value, b[i]));
  const hooks = {
    useState(initial) {
      const n = index++;
      if (!(n in state)) state[n] = typeof initial === 'function' ? initial() : initial;
      return [state[n], value => { const next = typeof value === 'function' ? value(state[n]) : value; if (!Object.is(next, state[n])) { state[n] = next; dirty = true; } }];
    },
    useRef(initial) {
      const n = index++;
      if (!(n in state)) state[n] = {current: initial};
      return state[n];
    },
    useEffect(fn, deps) {
      const n = index++;
      const previous = effectSlots[n];
      if (!previous || !same(previous.deps, deps)) {
        pendingEffects.push(() => { previous?.cleanup?.(); effectSlots[n] = {deps, cleanup: fn()}; });
      }
    },
  };
  const navigator = {
    ...(noCanShare ? {} : {canShare(data) { canShareCalls.push(data); return canShareImpl ? canShareImpl(data) : fileCapable; }}),
    async share(data) { navigatorCalls.push(data); if (shareImpl) return shareImpl(data); },
  };
  const fetch = async (url, init = {}) => {
    const call = {url, init, body: init.body ? JSON.parse(init.body) : undefined};
    fetchCalls.push(call);
    return fetchImpl ? fetchImpl(call) : pngResponse();
  };
  const exports = {};
  const jsx = (type, props) => typeof type === 'function' ? type(props ?? {}) : {type, props: props ?? {}};
  vm.runInNewContext(componentCode, {
    exports, navigator, fetch, Response, Blob, File, Uint8Array, Promise, Error, Object, JSON, AbortController,
    setTimeout: (fn, ms) => { timers.push({fn, ms}); return timers.length; }, clearTimeout: () => {},
    require(name) {
      if (name === 'react') return hooks;
      if (name === 'react/jsx-runtime') return {jsx, jsxs: jsx, Fragment: 'fragment'};
      if (name === 'next-intl') return {useLocale: () => locale, useTranslations: namespace => { assert.equal(namespace, 'post.share'); return t; }};
      if (name === '@/lib/sharing/share-card') return helpers.exports;
      throw Error('Unexpected module ' + name);
    },
  });
  function render(next) {
    if (next) props = {...props, ...next};
    do {
      index = 0;
      dirty = false;
      tree = exports.default(props);
      while (pendingEffects.length) pendingEffects.shift()();
    } while (dirty);
  }
  async function flush() {
    for (let n = 0; n < 30; n++) {
      await new Promise(resolve => setImmediate(resolve));
      if (dirty) render();
    }
  }
  function nodes(node = tree) {
    const walk = value => {
      if (!value || typeof value !== 'object') return [];
      if (Array.isArray(value)) return value.flatMap(walk);
      return [value, ...walk(value.props?.children)];
    };
    return walk(node);
  }
  function text(node) {
    if (node == null || node === false) return '';
    if (Array.isArray(node)) return node.map(text).join('');
    return typeof node === 'object' ? text(node.props?.children) : String(node);
  }
  const button = () => nodes().find(n => n.type === 'button');
  async function click() {
    const control = button();
    assert.ok(control, 'share card button must render');
    control.props.onClick();
    await flush();
  }
  render();
  return {
    t, helpers, render, flush, nodes, text, button, click, navigatorCalls, canShareCalls, fetchCalls, timers,
    buttonLabel: () => text(button()?.props?.children),
    alert: () => nodes().find(n => n.props?.role === 'alert'),
    status: () => nodes().find(n => n.props?.role === 'status'),
  };
}

for (const locale of ['en', 'ja']) {
  test(`${locale}: first tap shares one PNG file with no url or text`, async () => {
    const f = fixture(locale);
    assert.equal(f.buttonLabel(), f.t('shareCardAsPicture'));
    await f.click();
    assert.equal(f.fetchCalls.length, 1);
    assert.equal(f.fetchCalls[0].url, `/api/posts/${postId}/card-image`);
    assert.equal(f.fetchCalls[0].init.method, 'POST');
    assert.deepEqual(f.fetchCalls[0].body, {locale});
    assert.equal(f.canShareCalls.length, 1);
    assert.equal(f.canShareCalls[0].files.length, 1);
    assert.equal(f.navigatorCalls.length, 1);
    const data = f.navigatorCalls[0];
    assert.deepEqual(Object.keys(data), ['files'], 'the share sheet gets the file and nothing else');
    assert.equal(data.files.length, 1);
    const file = data.files[0];
    assert.equal(file.name, 'nutrition-card.png');
    assert.equal(file.type, 'image/png');
    assert.ok(file.size > 0);
    assert.equal('url' in data, false);
    assert.equal('text' in data, false);
    assert.equal('title' in data, false);
    assert.equal(f.alert(), undefined);
    assert.equal(f.buttonLabel(), f.t('shareCardAsPicture'));
  });

  test(`${locale}: changing the meal or language while making frees the button and aborts the old request`, async () => {
    let release, signal;
    const f = fixture(locale, {}, {fetchImpl: call => { signal = call.init.signal; return new Promise(resolve => { release = () => resolve(pngResponse()); }); }});
    const pending = f.click();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(f.button().props['aria-busy'], true);
    f.render({mealKey: 'meal-2'});
    assert.notEqual(f.button().props['aria-busy'], true, 'a new key starts ready');
    assert.equal(signal.aborted, true, 'the previous render is aborted');
    release();
    await pending;
    await f.flush();
  });
  test(`${locale}: a cancelled share is not a failure`, async () => {
    const f = fixture(locale, {}, {shareImpl: async () => { throw new DOMException('Share canceled', 'AbortError'); }});
    await f.click();
    assert.equal(f.navigatorCalls.length, 1);
    assert.equal(f.alert(), undefined);
    assert.equal(f.status(), undefined);
    assert.equal(f.buttonLabel(), f.t('shareCardAsPicture'));
  });

  test(`${locale}: a share refused after the async render (NotAllowedError) saves the picture instead of failing`, async () => {
    const f = fixture(locale, {}, {shareImpl: async () => { throw new DOMException('No user gesture', 'NotAllowedError'); }});
    await f.click();
    assert.equal(f.navigatorCalls.length, 1);
    assert.equal(f.helpers.anchors.length, 1, 'the made picture is saved');
    assert.equal(f.text(f.status()?.props?.children), f.t('pictureSaved'));
    assert.equal(f.alert(), undefined, 'no failure line');
  });
  test(`${locale}: without file sharing the picture is saved and Picture saved shows`, async () => {
    const f = fixture(locale, {}, {fileCapable: false});
    await f.click();
    assert.equal(f.navigatorCalls.length, 0);
    assert.equal(f.helpers.blobUrls.length, 1);
    assert.equal(f.helpers.anchors.length, 1);
    assert.equal(f.helpers.anchors[0].download, 'nutrition-card.png');
    assert.equal(f.helpers.anchors[0].href, f.helpers.blobUrls[0].url);
    assert.equal(f.helpers.appended.length, 1);
    f.helpers.runTimers();
    assert.deepEqual(f.helpers.revoked, [f.helpers.blobUrls[0].url]);
    assert.equal(f.text(f.status()?.props?.children), f.t('pictureSaved'));
    assert.equal(f.alert(), undefined);
    assert.equal(f.buttonLabel(), f.t('shareCardAsPicture'), 'the button stays available');
  });

  test(`${locale}: making the picture blocks a second tap and later taps reuse the kept picture`, async () => {
    let release;
    const pending = new Promise(resolve => { release = resolve; });
    const f = fixture(locale, {}, {fetchImpl: () => pending});
    const control = f.button();
    control.props.onClick();
    control.props.onClick();
    await f.flush();
    assert.equal(f.fetchCalls.length, 1, 'a second tap while making makes no second request');
    assert.equal(f.buttonLabel(), f.t('makingPicture'));
    assert.equal(f.button().props['aria-busy'], true);
    assert.equal(f.button().props['aria-disabled'], true);
    release(pngResponse());
    await f.flush();
    assert.equal(f.navigatorCalls.length, 1);
    assert.equal(f.buttonLabel(), f.t('shareCardAsPicture'));
    await f.click();
    assert.equal(f.fetchCalls.length, 1, 'a later tap opens the share sheet with the kept picture');
    assert.equal(f.navigatorCalls.length, 2);
    f.render({mealKey: 'changed-meal'});
    await f.click();
    assert.equal(f.fetchCalls.length, 2, 'a changed meal makes a new picture');
  });

  test(`${locale}: failure shows one line and the same button becomes Try again`, async () => {
    let fail = true;
    const f = fixture(locale, {}, {fetchImpl: () => fail ? new Response(null, {status: 503}) : pngResponse()});
    await f.click();
    assert.equal(f.fetchCalls.length, 1);
    assert.equal(f.text(f.alert()?.props?.children), f.t('pictureFailed'));
    assert.equal(f.buttonLabel(), f.t('tryAgain'));
    assert.equal(f.navigatorCalls.length, 0);
    fail = false;
    await f.click();
    assert.equal(f.fetchCalls.length, 2);
    assert.equal(f.alert(), undefined);
    assert.equal(f.navigatorCalls.length, 1);
    assert.equal(f.buttonLabel(), f.t('shareCardAsPicture'));
  });
}

test('a browser with no canShare still saves the picture', async () => {
  const f = fixture('en', {}, {noCanShare: true});
  await f.click();
  assert.equal(f.canShareCalls.length, 0);
  assert.equal(f.navigatorCalls.length, 0);
  assert.equal(f.helpers.anchors.length, 1);
  assert.equal(f.text(f.status()?.props?.children), 'Picture saved');
});

test('no button renders for a non-owner meal', () => {
  const f = fixture('en', {owner: false});
  assert.equal(f.nodes().length, 0);
  const overlay = source('src/components/OutlineOverlay.tsx');
  assert.match(overlay, /owner && status === 'ready' && showNutrition/);
  const detail = source('src/components/PostDetail.tsx');
  assert.match(detail, /<OutlineOverlay owner=\{owner\}/);
});

test('component message keys exist in EN and JA with the drawn words', () => {
  const en = JSON.parse(source('messages/en.json'));
  const ja = JSON.parse(source('messages/ja.json'));
  for (const key of ['shareCardAsPicture', 'makingPicture', 'pictureFailed', 'tryAgain', 'pictureSaved']) {
    assert.equal(typeof en.post.share[key], 'string', 'en ' + key);
    assert.equal(typeof ja.post.share[key], 'string', 'ja ' + key);
  }
  assert.equal(en.post.share.shareCardAsPicture, 'Share card as picture');
  assert.equal(en.post.share.makingPicture, 'Making the picture…');
  assert.equal(en.post.share.pictureFailed, 'The picture could not be made. Try again.');
  assert.equal(en.post.share.tryAgain, 'Try again');
  assert.equal(en.post.share.pictureSaved, 'Picture saved');
  assert.equal(ja.post.share.shareCardAsPicture, '栄養カードを画像で共有');
  assert.equal(ja.post.share.makingPicture, '画像を作成中…');
  assert.equal(ja.post.share.pictureFailed, '画像を作成できませんでした。もう一度お試しください。');
  assert.equal(ja.post.share.tryAgain, 'もう一度試す');
  assert.equal(ja.post.share.pictureSaved, '画像を保存しました');
  assert.equal(en.card.moreItems, '+ {count} more');
  assert.equal(ja.card.moreItems, 'ほか{count}品');
});

function strings(value, out = []) {
  if (typeof value === 'string' || typeof value === 'number') out.push(String(value));
  else if (Array.isArray(value)) for (const entry of value) strings(entry, out);
  else if (value && typeof value === 'object' && 'props' in value) strings(value.props?.children, out);
  return out;
}

test('long-meal picture shows the five biggest items and the remaining count in EN and JA', () => {
  const items = [
    {name: 'Sesame sauce', grams: 30, calories: 200},
    {name: 'Rice', grams: 150, calories: 250},
    {name: 'Small side', grams: 20, calories: 30},
    {name: 'Pork belly', grams: 120, calories: 500},
    {name: 'Udon', grams: 200, calories: 300},
    {name: 'Pickles', grams: 10, calories: 10},
    {name: 'Beef slices', grams: 100, calories: 400},
    {name: 'Broth', grams: 50, calories: 40},
  ];
  const data = {kind: 'meal', kcal: 1730, macros: {protein: 80, carbs: 150, fat: 90}, items};
  for (const locale of ['en', 'ja']) {
    const element = ResultsCard({...cardTranslators(locale), locale, data, size: 1080, itemLimit: 5, brand: 'No Excuses Food App'});
    const text = strings(element);
    const expected = ['Pork belly 120 g', 'Beef slices 100 g', 'Udon 200 g', 'Rice 150 g', 'Sesame sauce 30 g'].join(' · ');
    assert.ok(text.includes(expected), `${locale}: top five by calories in order: ${text.join(' | ')}`);
    for (const hidden of ['Small side', 'Pickles', 'Broth']) assert.equal(text.some(value => value.includes(hidden)), false, `${locale}: ${hidden} hidden`);
    const more = locale === 'en' ? '+ 3 more' : 'ほか3品';
    assert.ok(text.includes(more), `${locale}: more count shown`);
    assert.ok(text.includes('No Excuses Food App'));
    const full = ResultsCard({...cardTranslators(locale), locale, data, size: 1080});
    const fullText = strings(full);
    assert.ok(fullText.some(value => value.includes('Small side') && value.includes('Pickles') && value.includes('Broth')), `${locale}: live card lists every item`);
    assert.equal(fullText.some(value => value.includes(more)), false, `${locale}: no more count on the live card`);
  }
});
