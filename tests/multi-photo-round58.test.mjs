import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import {createTranslator} from 'next-intl';
import * as captureFailure from '../src/lib/posts/capture-failure.ts';
import {photoLimit,isPhotoLimitFull} from '../src/lib/posts/photo-limit.ts';

const read = file => fs.readFileSync(new URL('../' + file, import.meta.url), 'utf8');
const messages = Object.fromEntries(['en', 'ja'].map(locale => [locale, JSON.parse(read('messages/' + locale + '.json'))]));
const translator = (locale, namespace) => createTranslator({locale, messages: messages[locale], namespace, onError(error) { throw error; }});
const jsx = (type, props) => ({type, props});

function hookRuntime() {
  const slots = [];
  let cursor = 0;
  const hooks = {
    useState(initial) {
      const index = cursor++, slot = slots;
      if (!(index in slot)) slot[index] = {value: typeof initial === 'function' ? initial() : initial};
      return [slot[index].value, value => { slot[index].value = typeof value === 'function' ? value(slot[index].value) : value; }];
    },
    useRef(value) {
      const index = cursor++;
      return slots[index] ??= {current: value};
    },
    useCallback(fn) { cursor++; return fn; },
    useEffect(fn, deps) {
      const index = cursor++, previous = slots[index];
      if (!previous || !deps || deps.some((value, i) => value !== previous.deps?.[i])) slots[index] = {deps, cleanup: fn()};
    },
    useEffectEvent(fn) { cursor++; return fn; },
    useMemo(fn) { cursor++; return fn(); },
  };
  return {
    hooks,
    begin() { cursor = 0; },
  };
}

function loadLightComposer(locale, desktop) {
  const runtime = hookRuntime();
  const exports = {};
  const deps = {
    'react': runtime.hooks,
    'react/jsx-runtime': {jsx, jsxs: jsx},
    'next-intl': {useTranslations: namespace => translator(locale, namespace), useFormatter: () => ({dateTime: date => date.toISOString()})},
    '@/lib/ui/use-desktop': {useDesktop: () => desktop},
    './UploadBar': {default: () => null},
    './CameraPreview': {default: () => null},
    '@/components/ui/Icon': {Icon: 'span'},
    '@/components/ui/Button': {Button: 'button'},
    '@/components/PostHandle': {usePostHandle: () => 'owner'},
    '@/lib/posts/eaten-at': {toLocalInput: () => ''},
    '@/lib/posts/capture-failure': captureFailure,
    '@/lib/posts/photo-limit': {photoLimit,isPhotoLimitFull},
    '@/lib/posts/upload-manager': {MAX_SHOTS: 8},
    '@/components/VoiceButton': {default: () => null, useVoiceActivity: () => ({active: false, activeRef: {current: false}, onActiveChange() {}})},
  };
  vm.runInNewContext(ts.transpileModule(read('src/components/LightComposer.tsx'), {compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX}}).outputText, {
    exports,
    require(name) { assert.ok(name in deps, name); return deps[name]; },
    requestAnimationFrame: fn => { fn(); return 1; },
    cancelAnimationFrame() {},
    setTimeout: () => 1,
    clearTimeout() {},
  });
  const base = {
    shots: [{previewUrl: 'a'}], caption: 'meal', setCaption() {}, index: 0, setIndex() {},
    notEaten: [], setNotEaten() {}, when: null, setWhen() {}, locationEnabled: false, setLocationEnabled() {},
    saveAsMeal: false, setSaveAsMeal() {}, busy: false, error: null, pending: 0, storageFailureText: null,
    onBack() {}, onPhoto() {}, onSearch() {}, onPost() {}, onRetryUpload() {}, onRemove() {},
  };
  return props => {
    runtime.begin();
    return exports.default({...base, ...props});
  };
}

function nodes(value) {
  if (!value || typeof value !== 'object') return [];
  if (Array.isArray(value)) return value.flatMap(nodes);
  if (typeof value.type === 'function') return [value];
  return [value, ...nodes(value.props?.children)];
}
const text = tree => nodes(tree).flatMap(node => {
  const words = value => Array.isArray(value) ? value.flatMap(words) : typeof value === 'string' ? [value] : typeof value === 'number' ? [String(value)] : [];
  return words(node.props?.children);
}).join(' ');

test('EN and JA full and too-many wording are exact', () => {
  assert.equal(messages.en.capture.photos_full_notice, 'You can add up to 8 photos to one post.');
  assert.equal(messages.ja.capture.photos_full_notice, '1つの投稿に追加できる写真は8枚までです。');
  assert.equal(messages.en.capture.photos_too_many_notice, '{fit} of the {chosen} photos fit. The rest were not added.');
  assert.equal(messages.ja.capture.photos_too_many_notice, '{chosen}枚のうち{fit}枚を追加しました。残りは追加されていません。');
  for (const locale of ['en', 'ja']) {
    const t = translator(locale, 'capture');
    assert.equal(t('photos_too_many_notice', {fit: 5, chosen: 12}), locale === 'en'
      ? '5 of the 12 photos fit. The rest were not added.'
      : '12枚のうち5枚を追加しました。残りは追加されていません。');
  }
});

for (const desktop of [false, true]) for (const locale of ['en', 'ja']) {
  test(`LightComposer ${desktop ? 'desktop' : 'phone'} ${locale} shows the full line at 8 and hides the add tile`, () => {
    const render = loadLightComposer(locale, desktop);
    const shots = Array.from({length: 8}, (_, i) => ({previewUrl: 'blob:' + i}));
    const t = translator(locale, 'capture');
    const tree = render({shots, index: 0});
    const full = locale === 'en' ? 'You can add up to 8 photos to one post.' : '1つの投稿に追加できる写真は8枚までです。';
    assert.ok(text(tree).includes(full), text(tree));
    assert.equal(nodes(tree).some(n => n.type === 'button' && n.props?.['aria-label'] === t('take_another_photo')), false);
    assert.equal(nodes(tree).some(n => n.type === 'button' && text(n) === t('another_photo')), false);
    const before = render({shots: shots.slice(0, 2), index: 0});
    assert.ok(nodes(before).some(n => n.type === 'button' && text(n) === t('another_photo')), 'add control exists below 8');
    if (!desktop) assert.ok(nodes(before).some(n => n.type === 'button' && n.props?.['aria-label'] === t('take_another_photo')), 'add tile exists below 8');
    const overflow = render({shots, index: 0, tooMany: {fit: 5, chosen: 12}});
    assert.ok(text(overflow).includes(locale === 'en' ? '5 of the 12 photos fit. The rest were not added.' : '12枚のうち5枚を追加しました。残りは追加されていません。'));
    assert.equal(text(overflow).includes(full), false, 'too-many line replaces the full line');
  });
}

for (const desktop of [false, true]) {
  test(`LightComposer ${desktop ? 'desktop' : 'phone'} stays usable while uploading; Post off only when posting cannot work`, () => {
    const render = loadLightComposer('en', desktop);
    const t = translator('en', 'capture');
    const postButton = tree => nodes(tree).find(n => n.type === 'button' && (n.props?.children === 'Post' || n.props?.children === 'Posting…'));
    const shots = [{previewUrl: 'a'}, {previewUrl: 'b'}];
    assert.equal(postButton(render({shots})).props.disabled, false, 'ready to post');
    assert.equal(postButton(render({shots, pending: 1})).props.disabled, true, 'preparing');
    const uploadingTree = render({shots, upload: {state: 'uploading'}});
    assert.equal(postButton(uploadingTree).props.disabled, false, 'uploading leaves Post on');
    const remove = nodes(uploadingTree).find(n => n.type === 'button' && n.props?.['aria-label'] === 'Remove photo 1');
    assert.ok(remove && remove.props.disabled === false, 'strip usable while uploading');
    const back = nodes(uploadingTree).find(n => n.type === 'button' && n.props?.['aria-label'] === t('back_to_feed'));
    assert.ok(back && back.props.disabled === false, 'Back usable while uploading');
    const droppedTree = render({shots, upload: {state: 'failed', failure: {code: 'serverFailed'}}});
    assert.equal(postButton(droppedTree).props.disabled, false, 'dropped connection leaves Post on');
    const blockedTree = render({shots, upload: {state: 'failed', failure: {code: 'photoPreparationFailed'}}, uploadFailureText: 'photoPreparationFailed'});
    assert.equal(postButton(blockedTree).props.disabled, true, 'preparation failure turns Post off');
    assert.ok(text(blockedTree).includes('photoPreparationFailed'), 'Post-off failure shows its reason');
    let retries = 0;
    const retriedTree = render({shots, upload: {state: 'failed', failure: {code: 'photoPreparationFailed'}}, uploadFailureText: 'photoPreparationFailed', onRetryUpload: () => retries++});
    const retry = nodes(retriedTree).find(n => n.type === 'button' && n.props?.children === 'Try again');
    assert.ok(retry, 'Post-off failure offers Try again');
    retry.props.onClick();
    assert.equal(retries, 1);
    const storageTree = render({shots, upload: {state: 'failed', failureKind: 'storage', failure: {code: 'unknownFailure'}}, uploadFailureText: 'storage reason'});
    assert.equal(postButton(storageTree).props.disabled, true, 'storage failure turns Post off');
    const failedRemove = nodes(blockedTree).find(n => n.type === 'button' && n.props?.['aria-label'] === 'Remove photo 1');
    assert.ok(failedRemove && !failedRemove.props.disabled, 'blocked photo can still be removed');
    let selected = 0;
    const pendingTree = render({shots, pending: 2, onRetrySelected: () => selected++});
    const retrySelected = nodes(pendingTree).find(n => n.type === 'button' && n.props?.children === 'Retry selected photos');
    assert.ok(retrySelected, 'pending photos offer Retry selected photos');
    retrySelected.props.onClick();
    assert.equal(selected, 1);
    assert.equal(postButton(pendingTree).props.disabled, true, 'preparing keeps Post off');
    const almostFull = render({shots: [{previewUrl: 'a'}, {previewUrl: 'b'}, {previewUrl: 'c'}, {previewUrl: 'd'}, {previewUrl: 'e'}, {previewUrl: 'f'}, {previewUrl: 'g'}], pending: 1});
    assert.ok(text(almostFull).includes(t('photos_full_notice')), '7 stored plus 1 prepared counts as full in the composer');
  });
}

function loadCaptureSheet({locale = 'en', uploads = [], manager = {}, overrides = {}, fetcher} = {}) {
  const runtime = hookRuntime();
  const exports = {};
  const staged = [];
  const noop = () => null;
  let latest = null;
  const lightComposer = props => { latest = props; return null; };
  const deps = {
    'react': runtime.hooks,
    'react/jsx-runtime': {jsx, jsxs: jsx},
    '@/lib/auth/fetch-as': {fetchAs: (_person, ...request) => fetch(...request)},
    '@/lib/auth/stored-session-owner': {storedSessionOwner: () => 'a'},
    'next-intl': {useTranslations: namespace => translator(locale, namespace), useLocale: () => locale},
    'next/navigation': {useRouter: () => ({refresh() {}})},
    './BarcodePrompt': {default: noop},
    '@/lib/ui/modal': {MODAL_LAYER: 'z-50', openModalFocus: () => ({updatePanel() {}, release() {}}), backdropDismiss: () => ({onClick: () => false})},
    '@/components/social/AudienceSheet': {default: noop},
    '@/lib/sharing/audience': {captureAudience: (value, fallback) => value ?? fallback},
    '@/lib/social/visibility': {isMealVisibility: value => value === 'only_me'},
    '@/i18n/format': {formatNumber: () => ''},
    '@/i18n/display-error': {DisplayError: class extends Error {}},
    '@/i18n/failure-messages': {useFailureMessages: () => () => ''},
    '@/lib/posts/capture-failure': {...captureFailure, captureFailureText: failure => failure?.code ?? null},
    '@/lib/posts/photo-limit': {photoLimit,isPhotoLimitFull},
    '@/lib/diagnostics/recorder': {record: () => {}},
    '@/lib/diagnostics/schema': {cameraFailure: () => ({})},
    './OpenFoodFactsAttribution': {default: noop},
    '@/lib/ui/use-desktop': {useDesktop: () => false},
    '@/lib/media/camera-mode': {useCameraMode: () => 'environment'},
    '@/lib/ui/scroll-lock': {lockBodyScroll: () => () => {}},
    '@/lib/fdc/gtin': {formatGtin: () => ''},
    '@/components/CorrectProductSheet': {default: noop},
    '@/components/LightComposer': {default: lightComposer},

    '@/components/SavePhoto': {iosNeedsSaveHint: () => false, SavePhotoPrompt: noop, shareOrDownloadPhoto: async () => {}},
    '@/lib/media/pack-photo-upload': {PackPhotoUpload: class {}},
    '@/lib/media/barcode-photo': {barcodePhotoOutcome: async () => ({}), barcodeDecoderOutcome: async () => ({})},
    '@/components/BarcodeScanner': {decodeBarcode: async () => null, decodeBarcodeFile: async () => null, loadBarcodeDecoder: async () => ({})},
    '@/lib/fdc/barcode-product': {barcodeAmounts: () => [], amountInBasis: () => null, packageAmount: () => null},
    '@/lib/nutrition/totals': {formatNutrition: () => ''},
    '@/components/FirstRunHint': {default: noop},
    '@/components/ModeStrip': {default: noop, BarcodeGlyph: noop, useModeSwipe: () => ({})},
    '@/components/FoodSearchPanel': {default: noop},
    '@/components/places/ChooseVenueSheet': {default: noop},
    '@/lib/venues/display': {displayVenueName: name => name ?? ''},
    '@/components/ui/Button': {Button: 'button'},
    '@/components/ui/Field': {Field: 'input'},
    '@/components/ui/Icon': {Icon: 'span'},
    '@/components/ui/TopBar': {TopBar: 'div'},
    '@/lib/location/capture': {requestLocation: async () => null},
    '@/lib/media/camera': {openCamera: async () => ({stream: {getTracks: () => [], getVideoTracks: () => [], getAudioTracks: () => []}, close() {}, flip: async () => ({})}), grabFrame: async () => ({}), cameraVideoConstraints: () => ({}), CameraFlipError: class extends Error {}},
    '@/lib/posts/upload-manager': {MAX_SHOTS: 8, uploadManager: {newest: () => null, stage: (files, fields) => { staged.push(files.map(file => file.name)); return 'op1'; }, update() {}, remove: async () => {}, retry() {}, post: async () => 'op1', ...manager}},
    '@/components/useUploads': {useUploads: () => uploads},
    '@/lib/posts/eaten-at': {fromLocalInput: () => new Date().toISOString(), toLocalInput: () => ''},
    '@/lib/theme/tokens': {tokens: {capture: {previewHeight: 300, previewTop: 0, controlsHeight: 80, controlsGap: 8, galleryIcon: 24, shutterSize: 64, shutterBorder: 3, shutterDisc: 56, thumbGap: 8, thumbSize: 64, addIcon: 20}, spacing: {'icon-small': 16, 'screen-x': 20}, brand: {barHeight: 44}, radii: {chip: 8}, colors: {}}},
    '@/components/VoiceButton': {default: noop, useVoiceActivity: () => ({active: false, activeRef: {current: false}, onActiveChange() {}})},
    ...overrides,
  };
  vm.runInNewContext(ts.transpileModule(read('src/components/CaptureSheet.tsx'), {compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX}}).outputText, {
    exports,
    console,
    File,
    Blob,
    FormData,
    AbortController,
    AbortSignal,
    Date,
    Intl,
    Event,
    CustomEvent,
    URL: {createObjectURL: file => 'blob:' + file.name, revokeObjectURL() {}},
    fetch: fetcher ?? (async () => ({ok: true, json: async () => ({default_visibility: 'only_me'})})),
    Response,
    setTimeout,
    clearTimeout,
    requestAnimationFrame: fn => { fn(); return 1; },
    cancelAnimationFrame() {},
    window: {visualViewport: undefined, addEventListener() {}, removeEventListener() {}, setTimeout, clearTimeout, setInterval: () => 1, clearInterval() {}},
    document: {querySelector: () => null, getElementById: () => null, addEventListener() {}, removeEventListener() {}, activeElement: null, body: {setAttribute() {}, removeAttribute() {}, contains: () => false}, documentElement: {setAttribute() {}, removeAttribute() {}, style: {}}},
    require(name) { assert.ok(name in deps, name); return deps[name]; },
  });
  const render = props => {
    latest = null;
    runtime.begin();
    const tree = exports.default({onClose() {}, initialMode: 'text', ...props});
    const visit = value => {
      if (!value || typeof value !== 'object') return false;
      if (Array.isArray(value)) return value.some(visit);
      if (value.type === lightComposer) { lightComposer(value.props); return true; }
      return visit(value.props?.children);
    };
    visit(tree);
    return latest ?? tree;
  };
  const settle = async () => { await Promise.resolve(); await new Promise(resolve => setImmediate(resolve)); await Promise.resolve(); };
  return {render, settle, staged, latest: () => latest};
}

test('CaptureSheet adds 5 of 12 selected files after 3 existing photos, keeps order, and names 5 and 12', async () => {
  const sheet = loadCaptureSheet();
  let latest = sheet.render();
  assert.ok(latest, 'composer rendered');
  const galleryInput = () => {
    const find = value => {
      if (!value || typeof value !== 'object') return null;
      if (Array.isArray(value)) { for (const child of value) { const hit = find(child); if (hit) return hit; } return null; }
      if (value.type === 'input' && value.props?.multiple === true) return value;
      return find(value.props?.children);
    };
    return find(latest.children);
  };
  const pick = async names => {
    galleryInput().props.onChange({target: {files: names.map(name => ({name, type: 'image/jpeg', size: 1})), value: ''}});
    await sheet.settle();
    latest = sheet.render();
  };
  await pick(['a', 'b', 'c']);
  assert.deepEqual([...latest.shots].map(shot => shot.file.name), ['a', 'b', 'c']);
  assert.equal(latest.tooMany, null);
  await pick(Array.from({length: 12}, (_, i) => 'q' + (i + 1)));
  assert.deepEqual([...latest.shots].map(shot => shot.file.name), ['a', 'b', 'c', 'q1', 'q2', 'q3', 'q4', 'q5']);
  assert.deepEqual({...latest.tooMany}, {fit: 5, chosen: 12});
  assert.deepEqual([...sheet.staged.at(-1)], ['a', 'b', 'c', 'q1', 'q2', 'q3', 'q4', 'q5']);
  await pick(['r1']);
  assert.equal(latest.tooMany, null, 'nothing fits when full: the full line explains it');
});

test('CaptureSheet camera view stays usable while uploading; Post off only when posting cannot work', async () => {
  const uploads = [];
  const retried = [];
  const sheet = loadCaptureSheet({locale: 'en', uploads, manager: {retry: id => retried.push(id)}});
  let tree = sheet.render({initialMode: 'photo'});
  assert.ok(tree, 'camera view rendered');
  const find = (value, predicate) => {
    if (!value || typeof value !== 'object') return null;
    if (Array.isArray(value)) { for (const child of value) { const hit = find(child, predicate); if (hit) return hit; } return null; }
    if (predicate(value)) return value;
    return find(value.props?.children, predicate);
  };
  const galleryInput = () => find(tree, n => n.type === 'input' && n.props?.multiple === true);
  const pick = async names => {
    galleryInput().props.onChange({target: {files: names.map(name => ({name, type: 'image/jpeg', size: 1})), value: ''}});
    await sheet.settle();
    const next = sheet.render({initialMode: 'photo'});
    tree = next;
    return next;
  };
  const postButton = () => find(tree, n => n.type === 'button' && n.props?.children === 'Post');
  // Three photos, then back to the camera view (composer off) while the upload is in flight.
  const composer = await pick(['a', 'b', 'c']);
  composer.onPhoto();
  uploads.push({operationId: 'op1', state: 'uploading'});
  tree = sheet.render({initialMode: 'photo'});
  assert.ok(postButton() && postButton().props.disabled === false, 'camera-view Post stays on while uploading');
  assert.equal(find(tree, n => n.props?.['aria-label'] === 'Take a photo')?.props.disabled, false, 'shutter usable while uploading');
  assert.equal(find(tree, n => n.props?.['aria-label'] === 'Choose from library')?.props.disabled, false, 'gallery usable while uploading');
  assert.equal(galleryInput()?.props.disabled, false, 'hidden gallery input enabled while uploading');
  assert.ok(find(tree, n => n.type === 'button' && n.props?.['aria-label'] === 'Remove photo 1'), 'thumbnails removable while uploading');
  // A preparation failure turns Post off, names the reason, and offers Try again in the camera view.
  uploads[0] = {operationId: 'op1', state: 'failed', failure: {code: 'photoPreparationFailed'}};
  tree = sheet.render({initialMode: 'photo'});
  assert.ok(postButton() && postButton().props.disabled === true, 'camera-view Post off for a blocking failure');
  const reason = find(tree, n => n.type === 'p' && n.props?.role === 'alert');
  assert.ok(reason && JSON.stringify(reason.props.children).includes('photoPreparationFailed'), 'camera view shows why Post is off');
  const retry = find(tree, n => n.type === 'button' && n.props?.children === 'Try again');
  assert.ok(retry, 'camera view offers Try again for a blocking failure');
  retry.props.onClick();
  assert.deepEqual(retried, ['op1'], 'camera retry reruns the failed upload');
  assert.ok(find(tree, n => n.type === 'button' && n.props?.['aria-label'] === 'Remove photo 1' && !n.props.disabled), 'blocked photo can still be removed');
  // A dropped connection leaves Post on.
  uploads[0] = {operationId: 'op1', state: 'failed', failure: {code: 'serverFailed'}};
  tree = sheet.render({initialMode: 'photo'});
  assert.ok(postButton() && postButton().props.disabled === false, 'dropped connection leaves Post on');
  // At 8 photos the camera view turns the shutter and the library off too.
  tree = await pick(['d', 'e', 'f', 'g', 'h']);
  if (typeof tree.onPhoto === 'function') { tree.onPhoto(); tree = sheet.render({initialMode: 'photo'}); }
  assert.equal(find(tree, n => n.props?.['aria-label'] === 'Take a photo')?.props.disabled, true, 'shutter disabled at 8 photos');
  assert.equal(find(tree, n => n.props?.['aria-label'] === 'Choose from library')?.props.disabled, true, 'library disabled at 8 photos');
  assert.equal(galleryInput()?.props.disabled, true, 'hidden gallery input disabled at 8 photos');
});
test('CaptureSheet camera view shows its own copy of the "5 of 12 fit" line', async () => {
  const sheet = loadCaptureSheet({locale: 'en'});
  let tree = sheet.render({initialMode: 'photo'});
  const find = (value, predicate) => {
    if (!value || typeof value !== 'object') return null;
    if (Array.isArray(value)) { for (const child of value) { const hit = find(child, predicate); if (hit) return hit; } return null; }
    if (predicate(value)) return value;
    return find(value.props?.children, predicate);
  };
  const pick = async names => {
    find(tree, n => n.type === 'input' && n.props?.multiple === true).props.onChange({target: {files: names.map(name => ({name, type: 'image/jpeg', size: 1})), value: ''}});
    await sheet.settle();
    tree = sheet.render({initialMode: 'photo'});
    if (typeof tree.onPhoto === 'function') { tree.onPhoto(); tree = sheet.render({initialMode: 'photo'}); }
    return tree;
  };
  await pick(['a', 'b', 'c']);
  await pick(Array.from({length: 12}, (_, i) => 'q' + (i + 1)));
  const notice = find(tree, n => n.type === 'p' && n.props?.role === 'status');
  assert.ok(notice, 'camera view shows a status line after overflow');
  assert.ok(JSON.stringify(notice.props.children).includes('5 of the 12 photos fit. The rest were not added.'), 'camera view names 5 and 12');
});

test('CaptureSheet counts a photo still being prepared toward full', async () => {
  const sheet = loadCaptureSheet({locale: 'en'});
  let tree = sheet.render({initialMode: 'photo'});
  const find = (value, predicate) => {
    if (!value || typeof value !== 'object') return null;
    if (Array.isArray(value)) { for (const child of value) { const hit = find(child, predicate); if (hit) return hit; } return null; }
    if (predicate(value)) return value;
    return find(value.children ?? value.props?.children, predicate);
  };
  const pick = async (names, props = {}) => {
    const input = find(tree, n => n.type === 'input' && n.props?.multiple === true);
    input.props.onChange({target: {files: names.map(name => ({name, type: 'image/jpeg', size: 1})), value: ''}});
    await sheet.settle();
    tree = sheet.render({initialMode: 'photo', ...props});
    return tree;
  };
  await pick(['f1', 'f2', 'f3', 'f4', 'f5', 'f6', 'f7']);
  // One more photo in attach mode fails to attach and stays prepared-but-unstored.
  await pick(['h'], {forPost: 'post-1'});
  tree = sheet.render({initialMode: 'photo'});
  assert.equal(typeof tree.onPhoto, 'function', 'composer shown while one photo is prepared');
  tree.onPhoto();
  tree = sheet.render({initialMode: 'photo'});
  assert.ok(find(tree, n => n.type === 'button' && n.props?.['aria-label'] === 'Add another photo') === null, '7 stored plus 1 prepared counts as full');
  const notice = find(tree, n => n.type === 'p' && n.props?.role === 'status');
  assert.ok(notice, 'full line shown for 7 stored plus 1 prepared');
});

test('CaptureSheet posts three sequential photos as one operation with three files in order', async () => {
  const posted = [];
  const sheet = loadCaptureSheet({locale: 'en', manager: {post: async id => { posted.push(id); return true; }}});
  let tree = sheet.render({initialMode: 'photo'});
  const find = (value, predicate) => {
    if (!value || typeof value !== 'object') return null;
    if (Array.isArray(value)) { for (const child of value) { const hit = find(child, predicate); if (hit) return hit; } return null; }
    if (predicate(value)) return value;
    return find(value.children ?? value.props?.children, predicate);
  };
  const pick = async names => {
    find(tree, n => n.type === 'input' && n.props?.multiple === true).props.onChange({target: {files: names.map(name => ({name, type: 'image/jpeg', size: 1})), value: ''}});
    await sheet.settle();
    tree = sheet.render({initialMode: 'photo'});
    return tree;
  };
  await pick(['a']);
  await pick(['b']);
  await pick(['c']);
  assert.deepEqual([...sheet.staged.at(-1)], ['a', 'b', 'c'], 'three sequential photos accumulate in order');
  await tree.onPost();
  await sheet.settle();
  assert.deepEqual(posted, ['op1'], 'one post call for the accumulated operation');
});

test('photoLimit and isPhotoLimitFull hold the capture photo rules', () => {
  assert.deepEqual(photoLimit({chosen: 12, kept: 3, pending: 0, max: 8}), {fit: 5, tooMany: {fit: 5, chosen: 12}});
  assert.deepEqual(photoLimit({chosen: 1, kept: 8, pending: 0, max: 8}), {fit: 0, tooMany: null});
  assert.deepEqual(photoLimit({chosen: 2, kept: 7, pending: 1, max: 8}), {fit: 0, tooMany: null});
  assert.deepEqual(photoLimit({chosen: 3, kept: 0, pending: 0, max: 1}), {fit: 1, tooMany: {fit: 1, chosen: 3}});
  assert.deepEqual(photoLimit({chosen: 0, kept: 0, pending: 0, max: 8}), {fit: 0, tooMany: null});
  assert.equal(isPhotoLimitFull({kept: 8, pending: 0, max: 8}), true);
  assert.equal(isPhotoLimitFull({kept: 7, pending: 1, max: 8}), true);
  assert.equal(isPhotoLimitFull({kept: 7, pending: 0, max: 8}), false);
});

// #2002: the sheet belongs to whoever opened it, also for a nutrition label and for spoken words.
import {tokens as realTokens} from '../src/lib/theme/tokens.ts';
test('a label photographed after someone else signed in is not read under their account', async () => {
  for (const switched of [false, true]) {
    let signedIn = 'A', closed = 0; const reads = [], uploads = [];
    const sheet = loadCaptureSheet({
      overrides: {
        '@/lib/theme/tokens': {tokens: realTokens},
        '@/lib/auth/stored-session-owner': {storedSessionOwner: () => signedIn},
        '@/lib/auth/fetch-as': {fetchAs: async (person, url) => { reads.push([person, url]); return Response.json({reading: {is_label: false}}); }},
        '@/lib/media/pack-photo-upload': {PackPhotoUpload: class { async prepare(file) { uploads.push(file.name); return {path: 'x', width: 1, height: 1}; } }},
        '@/components/BarcodeScanner': {decodeBarcode: async () => null, decodeBarcodeFile: async () => '4006381333931', loadBarcodeDecoder: async () => ({})},
        '@/lib/media/barcode-photo': {barcodePhotoOutcome: async () => ({state: 'found', code: '4006381333931'}), barcodeDecoderOutcome: async () => ({state: 'loaded'})},
      },
      manager: {noticeSignIn() {}},
      fetcher: async url => String(url).startsWith('/api/fdc/barcode') ? Response.json({}, {status: 404}) : Response.json({default_visibility: 'only_me'}),
    });
    const all = value => !value || typeof value !== 'object' ? [] : Array.isArray(value) ? value.flatMap(all) : [value, ...all(value.props?.children)];
    const words = value => typeof value === 'string' ? value : Array.isArray(value) ? value.map(words).join('') : value?.props ? words(value.props.children) : '';
    const props = {initialMode: 'barcode', onClose() { closed++; }};
    const draw = async () => { let tree; for (let i = 0; i < 4; i++) { tree = sheet.render(props); await sheet.settle(); } return all(tree); };
    const choose = async name => { const input = (await draw()).find(node => node.type === 'input' && node.props.type === 'file' && !node.props.capture); assert.ok(input, 'file input'); input.props.onChange({target: {files: [{name, type: 'image/jpeg', size: 1}], value: ''}}); await sheet.settle(); };
    await choose('pack.jpg');
    const label = (await draw()).find(node => node.type === 'button' && /photograph the nutrition label/i.test(words(node)));
    assert.ok(label, 'the label step is offered'); label.props.onClick(); await draw();
    if (switched) signedIn = 'B';
    await choose('label.jpg'); await draw();
    assert.deepEqual(uploads, switched ? [] : ['label.jpg']); assert.equal(closed, switched ? 1 : 0);
    assert.deepEqual(reads, switched ? [] : [['A', '/api/label/read']]);
  }
});
test('the microphones and the correction form in the sheet get the person who opened it', () => {
  let signedIn = 'A';
  const sheet = loadCaptureSheet({overrides: {'@/lib/auth/stored-session-owner': {storedSessionOwner: () => signedIn}}});
  sheet.render(); signedIn = 'B';
  assert.equal(sheet.render().person, 'A');
  assert.equal(read('src/components/LightComposer.tsx').split('<VoiceButton ').length, read('src/components/LightComposer.tsx').split('<VoiceButton person={p.person} ').length);
  assert.match(read('src/components/CaptureSheet.tsx'), /<VoiceButton person=\{openedBy\} /); assert.match(read('src/components/CaptureSheet.tsx'), /<CorrectProductSheet person=\{openedBy\} /);
});
