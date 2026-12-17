import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import {createTranslator} from 'next-intl';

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
  test(`LightComposer ${desktop ? 'desktop' : 'phone'} disables Post while preparing, failed or uploading and locks the strip`, () => {
    const render = loadLightComposer('en', desktop);
    const postButton = tree => nodes(tree).find(n => n.type === 'button' && (n.props?.children === 'Post' || n.props?.children === 'Posting…'));
    const shots = [{previewUrl: 'a'}, {previewUrl: 'b'}];
    assert.equal(postButton(render({shots})).props.disabled, false, 'ready to post');
    assert.equal(postButton(render({shots, pending: 1})).props.disabled, true, 'preparing');
    const failedTree = render({shots, upload: {state: 'failed'}});
    assert.equal(postButton(failedTree).props.disabled, true, 'failed');
    let retries = 0;
    const retriedTree = render({shots, upload: {state: 'failed'}, onRetryUpload: () => retries++});
    const retry = nodes(retriedTree).find(n => n.type === 'button' && n.props?.children === 'Try again');
    assert.ok(retry, 'failed upload offers Try again');
    retry.props.onClick();
    assert.equal(retries, 1);
    assert.ok(text(retriedTree).includes('Upload failed'));
    const uploadingTree = render({shots, upload: {state: 'uploading'}});
    assert.equal(postButton(uploadingTree).props.disabled, true, 'uploading keeps Post off');
    const remove = nodes(uploadingTree).find(n => n.type === 'button' && n.props?.['aria-label'] === 'Remove photo 1');
    assert.ok(remove && remove.props.disabled === true, 'strip locked while uploading');
    const failedRemove = nodes(failedTree).find(n => n.type === 'button' && n.props?.['aria-label'] === 'Remove photo 1');
    assert.ok(failedRemove && !failedRemove.props.disabled, 'failed photo can be removed');
    let selected = 0;
    const pendingTree = render({shots, pending: 2, onRetrySelected: () => selected++});
    const retrySelected = nodes(pendingTree).find(n => n.type === 'button' && n.props?.children === 'Retry selected photos');
    assert.ok(retrySelected, 'pending photos offer Retry selected photos');
    retrySelected.props.onClick();
    assert.equal(selected, 1);
    assert.equal(postButton(pendingTree).props.disabled, true, 'preparing keeps Post off');
  });
}

function loadCaptureSheet({locale = 'en', uploads = []} = {}) {
  const runtime = hookRuntime();
  const exports = {};
  const staged = [];
  const noop = () => null;
  let latest = null;
  const lightComposer = props => { latest = props; return null; };
  const deps = {
    'react': runtime.hooks,
    'react/jsx-runtime': {jsx, jsxs: jsx},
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
    '@/lib/posts/capture-failure': {CaptureFailureError: class extends Error {}, captureFailureText: () => null, failureFromResponse: () => ({})},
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
    '@/components/ui/Button': {Button: 'button'},
    '@/components/ui/Field': {Field: 'input'},
    '@/components/ui/Icon': {Icon: 'span'},
    '@/components/ui/TopBar': {TopBar: 'div'},
    '@/lib/location/capture': {requestLocation: async () => null},
    '@/lib/media/camera': {openCamera: async () => ({stream: {getTracks: () => [], getVideoTracks: () => [], getAudioTracks: () => []}, close() {}, flip: async () => ({})}), grabFrame: async () => ({}), cameraVideoConstraints: () => ({}), CameraFlipError: class extends Error {}},
    '@/lib/posts/upload-manager': {uploadManager: {newest: () => null, stage: (files, fields) => { staged.push(files.map(file => file.name)); return 'op1'; }, update() {}, remove: async () => {}, retry() {}}},
    '@/components/useUploads': {useUploads: () => uploads},
    '@/lib/posts/eaten-at': {fromLocalInput: () => new Date().toISOString(), toLocalInput: () => ''},
    '@/lib/theme/tokens': {tokens: {capture: {previewHeight: 300, previewTop: 0, controlsHeight: 80, controlsGap: 8, galleryIcon: 24, shutterSize: 64, shutterBorder: 3, shutterDisc: 56, thumbGap: 8, thumbSize: 64, addIcon: 20}, spacing: {'icon-small': 16, 'screen-x': 20}, brand: {barHeight: 44}, radii: {chip: 8}, colors: {}}},
    '@/components/VoiceButton': {default: noop, useVoiceActivity: () => ({active: false, activeRef: {current: false}, onActiveChange() {}})},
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
    fetch: async () => ({ok: true, json: async () => ({default_visibility: 'only_me'})}),
    Response,
    setTimeout,
    clearTimeout,
    requestAnimationFrame: fn => { fn(); return 1; },
    cancelAnimationFrame() {},
    window: {visualViewport: undefined, addEventListener() {}, removeEventListener() {}, setTimeout, clearTimeout},
    document: {querySelector: undefined, querySelector: () => null, getElementById: () => null, addEventListener() {}, removeEventListener() {}, activeElement: null, body: {setAttribute() {}, removeAttribute() {}, contains: () => false}, documentElement: {setAttribute() {}, removeAttribute() {}, style: {}}},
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

test('CaptureSheet camera view keeps Post off and controls locked while uploading, and shows the notices', async () => {
  const uploads = [];
  const sheet = loadCaptureSheet({uploads});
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
  // Three photos, then back to the camera view (composer off) while the upload is in flight.
  const composer = await pick(['a', 'b', 'c']);
  composer.onPhoto();
  uploads.push({operationId: 'op1', state: 'uploading'});
  tree = sheet.render({initialMode: 'photo'});
  const post = find(tree, n => n.type === 'button' && n.props?.children === 'Post');
  assert.ok(post && post.props.disabled === true, 'camera-view Post stays off while uploading');
  assert.equal(find(tree, n => n.props?.['aria-label'] === 'Take a photo')?.props.disabled, true, 'shutter locked while uploading');
  assert.equal(find(tree, n => n.props?.['aria-label'] === 'Choose from library')?.props.disabled, true, 'gallery locked while uploading');
  assert.equal(find(tree, n => n.props?.multiple === true)?.props.disabled, true, 'hidden gallery input disabled while uploading');
  // An overflowing selection in the camera view shows the too-many line.
  const overflowing = await pick(Array.from({length: 12}, (_, i) => 'q' + (i + 1)));
  overflowing.onPhoto();
  uploads.length = 0;
  tree = sheet.render({initialMode: 'photo'});
  const notice = find(tree, n => n.type === 'p' && n.props?.role === 'status');
  assert.ok(notice, 'camera view notice rendered');
  const words = value => Array.isArray(value) ? value.flatMap(words) : typeof value === 'string' ? [value] : typeof value === 'number' ? [String(value)] : [];
  assert.equal(words(notice.props.children).join(' '), '5 of the 12 photos fit. The rest were not added.');
});
