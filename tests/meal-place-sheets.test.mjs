import test from 'node:test';
import assert from 'node:assert/strict';
import ts from 'typescript';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {englishIntl} from './fixtures/english-intl.mjs';
import * as placeTypes from '../src/lib/places/types.ts';

const messages = JSON.parse(readFileSync(new URL('../messages/en.json', import.meta.url), 'utf8'));
const en = messages.place;
const capture = messages.capture;
const postId = '00000000-0000-4000-8000-000000000001';
const placeId = '00000000-0000-4000-8000-000000000002';
const otherPlace = '00000000-0000-4000-8000-000000000003';

function source(path) {
  return ts.transpileModule(readFileSync(path, 'utf8'), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.ReactJSX,
    },
  }).outputText;
}

function jsx(type, props, ...children) {
  const flat = children.flat(Infinity).filter(child => child != null && child !== false);
  if (typeof type === 'function') return type({...(props ?? {}), children: flat});
  return {type, props: props ?? {}, children: flat};
}

function nodes(tree) {
  if (!tree || typeof tree !== 'object') return [];
  if (Array.isArray(tree)) return tree.flatMap(nodes);
  return [tree, ...nodes(tree.props?.children)];
}

function text(tree) {
  if (tree == null || typeof tree === 'boolean') return '';
  if (Array.isArray(tree)) return tree.map(text).join(' ');
  if (typeof tree === 'string' || typeof tree === 'number') return String(tree);
  if (tree?.props?.children) return text(tree.props.children);
  return '';
}

function mount(path, props, {fetch = async () => { throw Error('unexpected fetch'); }, extra = {}} = {}) {
  const effects = [];
  let cursor = 0;
  const slots = [];
  const hooks = {
    useState(initial) {
      const i = cursor++;
      if (!(i in slots)) slots[i] = typeof initial === 'function' ? initial() : initial;
      return [slots[i], value => { slots[i] = typeof value === 'function' ? value(slots[i]) : value; }];
    },
    useRef(initial) {
      const i = cursor++;
      return slots[i] ??= {current: initial};
    },
    useCallback(fn) { cursor++; return fn; },
    useMemo(fn) { cursor++; return fn(); },
    useEffect(fn, deps) {
      const i = cursor++;
      const previous = slots[i];
      if (!previous || !deps || deps.length !== previous.deps.length || deps.some((value, j) => !Object.is(value, previous.deps[j]))) {
        slots[i] = {deps};
        effects.push(() => {
          previous?.cleanup?.();
          const cleanup = fn();
          slots[i].cleanup = typeof cleanup === 'function' ? cleanup : undefined;
        });
      }
    },
  };
  const base = {
    react: hooks,
    'react/jsx-runtime': {jsx, jsxs: jsx, Fragment: 'fragment'},
    'next-intl': englishIntl,
    'next/navigation': {useRouter: () => ({refresh() {}})},
    '@/i18n/format': {
      formatNumber: (_locale, value) => String(value),
    },
    '@/components/ui/Sheet': {Sheet: 'Sheet'},
    '@/components/ui/Button': {Button: 'Button'},
    '@/lib/location/capture': {
      requestLocation: async () => ({lat: 35.65, lng: 139.7, accuracy_m: 12}),
    },
    '@/lib/places/types': placeTypes,
    ...extra,
  };
  const exports = {};
  vm.runInNewContext(source(path), {
    exports, fetch, Response, console,
    require(name) {
      if (name in base) return base[name];
      throw Error('Unexpected import ' + name + ' in ' + path);
    },
  });
  const render = () => { cursor = 0; return exports.default(props); };
  const flush = async () => {
    for (let n = 0; n < 8; n++) {
      while (effects.length) effects.shift()();
      await new Promise(resolve => setImmediate(resolve));
    }
    return render();
  };
  return {render, flush};
}

test('MealPlaceSection: meal page place line, eaten-here count, only-you-see, remove', () => {
  const section = mount('src/components/places/MealPlaceSection.tsx', {
    postId,
    initial: {place_id: placeId, name: 'Home', meal_count: 2, has_location: true},
  }, {
    extra: {
      '@/components/places/ChoosePlaceSheet': {default: () => null},
      '@/components/places/NamePlaceSheet': {default: () => null},
      '@/components/places/RemovePlaceSheet': {default: () => null},
    },
  });
  const tree = section.render();
  const copy = text(tree);
  assert.ok(copy.includes(en.placeLabel));
  assert.ok(copy.includes('Home'));
  assert.ok(copy.includes(en.change));
  assert.ok(copy.includes('You have eaten 2 meals here.'));
  assert.ok(copy.includes(en.onlyYouSee));
  assert.ok(copy.includes(en.removePlace));
  assert.ok(nodes(tree).some(node => node.props?.['data-meal-place']));
});

test('MealPlaceSection: no place saved shows Add a place', () => {
  const section = mount('src/components/places/MealPlaceSection.tsx', {
    postId,
    initial: {place_id: null, name: null, meal_count: null, has_location: false},
  }, {
    extra: {
      '@/components/places/ChoosePlaceSheet': {default: () => null},
      '@/components/places/NamePlaceSheet': {default: () => null},
      '@/components/places/RemovePlaceSheet': {default: () => null},
    },
  });
  const copy = text(section.render());
  assert.ok(copy.includes(en.noPlaceSaved));
  assert.ok(copy.includes(en.addPlace));
});

test('ChoosePlaceSheet: shows Moving… while pick is in flight', async () => {
  let resolvePick;
  const sheet = mount('src/components/places/ChoosePlaceSheet.tsx', {
    open: true,
    currentPlaceId: null,
    onClose() {},
    onPick: () => new Promise(resolve => { resolvePick = resolve; }),
    onWhereIAmNow() {},
  }, {
    fetch: async () => Response.json({places: [{id: placeId, name: 'Home', meal_count: 1}]}),
  });
  sheet.render();
  await sheet.flush();
  const row = nodes(sheet.render()).find(node => node.type === 'button' && text(node).includes('Home'));
  void row.props.onClick();
  const moving = text(sheet.render());
  assert.ok(moving.includes(en.moving));
  resolvePick();
});

test('ChoosePlaceSheet: move failure shows could not change', async () => {
  const sheet = mount('src/components/places/ChoosePlaceSheet.tsx', {
    open: true,
    currentPlaceId: null,
    onClose() {},
    onPick: async () => { throw Error('move failed'); },
    onWhereIAmNow() {},
  }, {
    fetch: async () => Response.json({places: [{id: placeId, name: 'Home', meal_count: 1}]}),
  });
  sheet.render();
  await sheet.flush();
  const row = nodes(sheet.render()).find(node => node.type === 'button' && text(node).includes('Home'));
  await row.props.onClick();
  await sheet.flush();
  const copy = text(sheet.render());
  assert.ok(copy.includes(en.couldNotChange));
  assert.ok(copy.includes(en.tryAgain));
});

test('ChoosePlaceSheet: Try again clears move error so the person can pick again', async () => {
  let picks = 0;
  const sheet = mount('src/components/places/ChoosePlaceSheet.tsx', {
    open: true,
    currentPlaceId: null,
    onClose() {},
    onPick: async () => {
      picks++;
      if (picks === 1) throw Error('move failed');
    },
    onWhereIAmNow() {},
  }, {
    fetch: async () => Response.json({places: [{id: placeId, name: 'Home', meal_count: 1}]}),
  });
  sheet.render();
  await sheet.flush();
  const row = () => nodes(sheet.render()).find(node => node.type === 'button' && text(node).includes('Home'));
  await row().props.onClick();
  await sheet.flush();
  assert.ok(text(sheet.render()).includes(en.tryAgain));
  const retry = nodes(sheet.render()).find(node => node.type === 'button' && text(node) === en.tryAgain);
  retry.props.onClick();
  assert.ok(!text(sheet.render()).includes(en.couldNotChange));
  await row().props.onClick();
  await sheet.flush();
  assert.equal(picks, 2);
});

test('ChoosePlaceSheet: saved places, Current mark, Where I am now, Cancel', async () => {
  const fetches = [];
  const sheet = mount('src/components/places/ChoosePlaceSheet.tsx', {
    open: true,
    currentPlaceId: placeId,
    onClose() {},
    onPick() {},
    onWhereIAmNow() {},
  }, {
    fetch: async (url, init) => {
      fetches.push({url, init});
      return Response.json({places: [
        {id: placeId, name: 'Home', meal_count: 2},
        {id: otherPlace, name: 'Work', meal_count: 1},
      ]});
    },
  });
  sheet.render();
  const tree = await sheet.flush();
  const copy = text(tree);
  assert.ok(copy.includes('Home'));
  assert.ok(copy.includes(en.current));
  assert.ok(copy.includes('Work'));
  assert.ok(copy.includes(en.whereIAmNow));
  assert.ok(copy.includes(en.cancel));
  assert.equal(copy.includes(en.nameThisPlace), false);
  assert.equal(fetches[0].url, '/api/places');
});

test('NamePlaceSheet: Save posts save action with trimmed name and coords', async () => {
  let body;
  const sheet = mount('src/components/places/NamePlaceSheet.tsx', {
    open: true,
    postId,
    coords: {lat: 35.65, lng: 139.7, accuracy_m: 9},
    onClose() {},
    onSaved() {},
  }, {
    fetch: async (_url, init) => {
      body = JSON.parse(init.body);
      return Response.json({ok: true});
    },
  });
  sheet.render();
  const input = nodes(sheet.render()).find(node => node.props?.maxLength);
  input.props.onChange({target: {value: '  Home  '}});
  const save = nodes(sheet.render()).find(node => node.type === 'Button' && text(node) === en.save);
  await save.props.onClick();
  assert.deepEqual(body, {action: 'save', name: 'Home', lat: 35.65, lng: 139.7, accuracy_m: 9});
});

test('NamePlaceSheet: Home Work Café suggestions, only-you-see line, Not now and Save', () => {
  const sheet = mount('src/components/places/NamePlaceSheet.tsx', {
    open: true,
    postId,
    coords: null,
    onClose() {},
    onSaved() {},
  });
  const tree = sheet.render();
  const copy = text(tree);
  assert.ok(copy.includes(en.suggest_Home));
  assert.ok(copy.includes(en.suggest_Work));
  assert.ok(copy.includes(en.suggest_Café));
  assert.ok(copy.includes(en.notNow));
  assert.ok(copy.includes(en.save));
  assert.ok(copy.includes(en.onlyYouSee));
  assert.equal(copy.includes('/ 40'), false);
  assert.equal(copy.includes(en.nameTooLong), false);
  const input = nodes(tree).find(node => node.props?.maxLength);
  input.props.onChange({target: {value: 'x'.repeat(placeTypes.PLACE_NAME_MAX + 1)}});
  assert.ok(text(sheet.render()).includes(en.nameTooLong));
});

test('RemovePlaceSheet: confirm copy posts unlink on Remove place', async () => {
  let body;
  const sheet = mount('src/components/places/RemovePlaceSheet.tsx', {
    open: true,
    postId,
    onClose() {},
    onRemoved() {},
  }, {
    fetch: async (_url, init) => {
      body = JSON.parse(init.body);
      return Response.json({ok: true});
    },
  });
  const tree = sheet.render();
  assert.ok(text(tree).includes(en.removeTitle));
  assert.ok(text(tree).includes(en.removeBody));
  const remove = nodes(tree).find(node => node.type === 'Button' && text(node) === en.removePlace);
  assert.ok(remove);
  await remove.props.onClick();
  assert.deepEqual(body, {action: 'unlink'});
});

test('capture composer surfaces location status lines when Save location runs', () => {
  const modules = {
    './UploadBar': {default: 'UploadBar'}, './CameraPreview': {default: 'CameraPreview'},
    '@/components/ui/Icon': {Icon: 'Icon'}, '@/components/ui/Button': {Button: 'Button'},
    '@/components/PostHandle': {usePostHandle: () => 'owner'},
    '@/lib/posts/eaten-at': {toLocalInput: () => ''},
    '@/lib/posts/upload-manager': {MAX_SHOTS: 8},
    '@/lib/posts/photo-limit': {photoLimit: () => false, isPhotoLimitFull: () => false},
    '@/components/VoiceButton': {default: 'VoiceButton', useVoiceActivity: () => ({active: false, activeRef: {current: false}, onActiveChange() {}})},
    '@/lib/ui/use-desktop': {useDesktop: () => false},
    '@/lib/posts/capture-failure': {isPostBlockingUploadFailure: () => false},
  };
  const base = {
    shots: [], caption: '', setCaption() {}, index: 0, setIndex() {}, notEaten: [], setNotEaten() {},
    when: null, setWhen() {}, locationEnabled: true, setLocationEnabled() {}, saveAsMeal: false, setSaveAsMeal() {},
    busy: false, error: null, pending: 0, onBack() {}, onPhoto() {}, onSearch() {}, onPost() {}, onRetryUpload() {},
    storageFailureText: null, onRemove() {},
  };
  const mountComposer = statusLine => mount('src/components/LightComposer.tsx', {...base, locationStatusLine: statusLine}, {extra: modules});
  assert.ok(text(mountComposer(capture.location_finding).render()).includes(capture.location_finding));
  assert.ok(text(mountComposer(capture.location_saved_here).render()).includes(capture.location_saved_here));
});