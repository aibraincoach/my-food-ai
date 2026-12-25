import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

// #1732 Part 1: the meal page moves between photos with the feed card's own
// swipe rail — one shared piece, no second mechanism and no phone arrows.
const read = name => readFileSync(new URL('../src/components/' + name, import.meta.url), 'utf8');
const carousel = read('Carousel.tsx'), meal = read('OutlineOverlay.tsx'), rail = read('PhotoRail.tsx');

const source = name => ts.transpileModule(read(name), {
  compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX},
}).outputText;
const jsx = (type, props) => ({type, props});
const turn = () => new Promise(resolve => setImmediate(resolve));
function nodes(tree) { if (!tree || typeof tree !== 'object') return []; if (Array.isArray(tree)) return tree.flatMap(nodes); return [tree, ...nodes(tree.props?.children)]; }

function mount(name, props, modules = {}) {
  const slots = [];
  let cursor = 0;
  const effects = [];
  const hooks = {
    useState(initial) { const i = cursor++; if (!(i in slots)) slots[i] = typeof initial === 'function' ? initial() : initial; return [slots[i], value => { slots[i] = typeof value === 'function' ? value(slots[i]) : value; }]; },
    useRef(initial) { const i = cursor++; return slots[i] ??= {current: initial}; },
    useContext() { cursor++; return null; },
    useMemo(fn) { cursor++; return fn(); },
    useCallback(fn) { cursor++; return fn; },
    useEffect(fn, deps) {
      const i = cursor++;
      const previous = slots[i];
      if (!previous || !deps || deps.length !== previous.deps.length || deps.some((value, j) => !Object.is(value, previous.deps[j]))) {
        slots[i] = {deps};
        effects.push(() => { previous?.cleanup?.(); const cleanup = fn(); slots[i].cleanup = typeof cleanup === 'function' ? cleanup : undefined; });
      }
    },
  };
  const base = {
    react: hooks, 'react/jsx-runtime': {jsx, jsxs: jsx, Fragment: 'fragment'},
    'next-intl': {useLocale: () => 'en', useTranslations: () => key => key},
    'next/navigation': {useRouter: () => ({refresh() {}})},
    '@/i18n/display-error': {DisplayError: class extends Error {}},
    '@/i18n/format': {formatDate: value => value, formatNumber: value => String(value), formatPortion: value => String(value), formatEnergy: value => String(value)},
    '@/lib/posts/feed-photo-url': {feedPhotoSrcSet: () => '', firstPhotoSources: () => ({src: ''}), firstPhotoUpgrade: () => Promise.resolve(), registerFirstPhoto: () => {}, finishFirstPhoto: () => {}, FEED_PHOTO_SIZES: '100vw'},
    '@/components/DeferredPrefetchLink': {default: 'link'},
    '@/components/DoubleTap': {default: 'DoubleTap'},
    '@/lib/posts/tap': {createTapController: () => ({})},
    '@/components/social/MealReactions': {PhotoLikeContext: 'PhotoLikeContext'},
    '@/lib/media/retained-image': {imageIdentity: value => value, retainedImageUrl: value => value},
    '@/lib/media/photo-retry': {usePhotoRetry: value => ({src: value, attempt: 0, retrying: false, failed: false, key: value, onError() {}, onLoad() {}})},
    '@/lib/media/near-viewport': {observeNearViewport: () => () => {}},
    '@/components/useRemovalMenus': {useRemovalMenus: () => ({})},
    '@/components/UndoToast': {default: 'UndoToast'},
    '@/lib/nutrition/totals': {toNumber: value => Number(value) || 0, hasNutrientTrace: () => false},
    '@/components/PhotoRemoval': {default: 'PhotoRemoval'},
    '@/components/EstimateFeedbackRow': {default: 'EstimateFeedbackRow'},
    '@/components/WaitExpectationLines': {default: 'WaitExpectationLines'},
    '@/components/social/SharedNumbers':{SharedNumbersBox:()=>null},'@/components/MealWaiting': {default: 'MealWaiting'},
    '@/components/ReportWrongNumber': {default: 'ReportWrongNumber'},
    '@/components/PhotoRail': {default: 'PhotoRail'},
    '@/components/DetailSecondary': {useDetailSecondary: () => null},
    '@/components/ui/Shimmer': {Shimmer: 'Shimmer'},
    '@/lib/nutrition/app-name': {displayItemName: item => item.name},
    '@/components/WineVolumeEditSheet': {default: 'WineVolumeEditSheet'},
    '@/lib/nutrition/resolution': {readResolution: () => null},
    '@/components/WineDetails': {default: 'WineDetails'},
    '@/components/MealDrinkEditSheet': {default: 'MealDrinkEditSheet'},
    '@/lib/intake/drinks-from-items': {isDrinkItem: () => false},
    '@/lib/nutrition/hot-pot': {sharedPotMarker: () => false},
    '@/components/LocalTime': {useDeviceTimeZone: () => 'UTC', LocalTime: 'LocalTime'},
    '@/lib/media/photo-box': {desktopPhotoVars: () => ({}), photoBoxStyle: () => ({})},
    '@/lib/intake/alcohol': {alcoholGrams: () => 0, isAlcoholic: () => false, itemAlcoholUnknown: () => false},
    '@/lib/nutrition/table': {nutritionTableRows: () => []},
    '@/lib/theme/tokens': {tokens: {spacing: {phone: 390}, detail: {outlineWidth: 2, chipX: 4}}},
    '@/components/OwnerMealNotices': {MealFailed: () => null, RefusedPhoto: () => null},
    '@/components/useDrinkCard': {useDrinkCard: () => null},
    '@/lib/pipeline/card-data': {localizeCardData: value => value, cardDataFromRow: () => ({})},
    '@/components/ResultsCard': {ARROW_GUTTER: 0, ResultsCard: 'ResultsCard'},
    '@/components/ItemRows': {default: 'ItemRows', outlineColor: () => '#000'},
    '@/components/ItemEditSheet': {default: 'ItemEditSheet'},
    '@/components/NutritionSummary': {default: 'NutritionSummary'},
    '@/components/NutritionTable': {default: 'NutritionTable'},
    '@/components/PostActions': {default: 'PostActions'},
    '@/components/ShareCardPicture': {default: 'ShareCardPicture'},
    '@/components/PostCaption': {default: 'PostCaption'},
    '@/components/PostHandle': {usePostHandle: () => 'owner', usePostAuthor: () => ({handle: 'owner', userId: 'owner', avatarMediaId: null})},
    ...modules,
  };
  const exports = {}, eventTarget = {listeners: {}};
  const window = {
    addEventListener(type, listener) { (eventTarget.listeners[type] ??= []).push(listener); },
    removeEventListener(type, listener) {
      const list = eventTarget.listeners[type];
      if (list) eventTarget.listeners[type] = list.filter(entry => entry !== listener);
    },
    dispatchEvent(event) {
      for (const listener of eventTarget.listeners[event.type] ?? []) listener(event);
      return true;
    },
  };
  vm.runInNewContext(source(name), {exports, Response, AbortController, console, window, CustomEvent: class CustomEvent {constructor(type, init) { this.type = type; this.detail = init?.detail; }}, require(moduleName) {
    if (moduleName in base) return base[moduleName];
    throw Error('Unexpected import ' + moduleName + ' in ' + name);
  }});
  const render = () => { cursor = 0; return exports.default(props); };
  const flush = async () => { for (let n = 0; n < 6; n++) { while (effects.length) effects.shift()(); await turn(); } return render(); };
  return {
    render, flush,
    dispatch(type, detail) { window.dispatchEvent(new CustomEvent(type, {detail})); },
    get windowListeners() { return Object.keys(eventTarget.listeners); },
  };
}

test('one rail implementation: the feed card and the meal page both use PhotoRail, and neither keeps its own rail or arrows', () => {
  assert.match(carousel, /import PhotoRail from '@\/components\/PhotoRail'/);
  assert.match(meal, /import PhotoRail from '@\/components\/PhotoRail'/);
  assert.match(carousel, /<PhotoRail count=\{totalSlides\} index=\{railIndex\} onIndexChange=\{changeIndex\}/);
  assert.match(meal, /<PhotoRail count=\{totalSlides\} index=\{railIndex\} onIndexChange=\{setSlide\} locked=\{drawing\} label=\{t\('mealPhotos'\)\}>/);
  // One scroll-snap row for both the feed card and the detail page, and no
  // Previous/Next buttons or arrow-key navigation on any screen size (RT, Dec 19).
  assert.match(rail, /snap-x snap-mandatory/);
  assert.ok(!/snap-x/.test(carousel), 'Carousel has no rail of its own');
  assert.ok(!/snap-x/.test(meal), 'meal page has no rail of its own');
  for (const [name, text] of [['PhotoRail', rail], ['Carousel', carousel], ['OutlineOverlay', meal]]) {
    assert.ok(!/previousSlide|nextSlide/.test(text), name + ' has no Previous/Next arrows');
    assert.ok(!/aria-label=\{t\('(?:previous|next)Slide'\)\}/.test(text), name + ' renders no arrow buttons');
    assert.ok(!/addEventListener\('keydown'/.test(text), name + ' has no arrow-key listener');
    assert.ok(!/onKeyDown/.test(text), name + ' has no keydown handler');
  }
  assert.ok(!/desktopArrows|windowKeys/.test(rail), 'no arrow props remain in PhotoRail');
  assert.ok(!/Not yet wired/.test(rail), 'stale comment removed');
  assert.match(rail, /if \(!element\.clientWidth \|\| locked\) return;/);
  assert.match(rail, /locked \? 'overflow-x-hidden' : 'overflow-x-auto'/);
  assert.match(rail, /addEventListener\('wheel', onWheel, \{passive: false\}\)/);
  assert.match(meal, /data-photo-dots/);
  assert.match(meal, /Array\.from\(\{length:totalSlides\},/);
  assert.match(meal, /dot===railIndex\?'bg-text':'bg-ring'/);
});

test('Carousel tells its parent which slide is showing, clamped to the photo slides (the feed dots)', async () => {
  const seen = [];
  const slides = ['/a.jpg', '/b.jpg', '/c.jpg'].map((url, i) => ({id: `p${i + 1}`, url, kind: 'photo'}));
  const props = {slides, caption: 'meal', postId: 'post-1', modelCommentId: null, fingerprint: null, nutrition: 'card', canAddNotEaten: true, onIndexChange: value => seen.push(value)};
  const mounted = mount('Carousel.tsx', props);
  let tree = await mounted.flush();
  let photoRail = nodes(tree).find(node => node.type === 'PhotoRail');
  assert.ok(photoRail, 'Carousel renders the shared rail');
  assert.equal(photoRail.props.count, 4, 'three photos plus the owner tile');
  assert.equal(photoRail.props.index, 0);
  photoRail.props.onIndexChange(1);
  tree = mounted.render();
  photoRail = nodes(tree).find(node => node.type === 'PhotoRail');
  assert.equal(photoRail.props.index, 1, 'the rail moved to slide 1');
  assert.deepEqual(seen, [1], 'the parent callback (PostActions dots) saw slide 1');
  photoRail.props.onIndexChange(3);
  tree = mounted.render();
  photoRail = nodes(tree).find(node => node.type === 'PhotoRail');
  assert.equal(photoRail.props.index, 3, 'the owner can reach the tile');
  assert.deepEqual(seen, [1, 2], 'the parent callback stays on the last photo slide, as main did');
});

test('meal page: the owner can reach the tile slide, and every slide index is clamped to a real slide', async () => {
  const slides = [{id: 'p1', url: '/a.jpg', kind: 'photo', width: 10, height: 10}, {id: 'p2', url: '/b.jpg', kind: 'photo', width: 10, height: 10}];
  const base = {initialized: true, postId: 'post-1', caption: 'meal', eatenAt: '2026-12-17T12:00:00Z', status: 'ready', photo: null, items: [], slides, desktopModal: false};
  const owner = mount('OutlineOverlay.tsx', {...base, owner: true, readOnly: false});
  let tree = await owner.flush();
  let photoRail = nodes(tree).find(node => node.type === 'PhotoRail');
  assert.equal(photoRail.props.count, 3, 'two photos plus the owner tile');
  assert.equal(photoRail.props.index, 0);
  let dots = nodes(tree).find(node => node.props?.['data-photo-dots']);
  assert.ok(dots, 'the meal page shows slide dots');
  assert.equal(dots.props.children.length, 3, 'one dot per slide including the owner tile');
  assert.match(dots.props.children[0].props.className, /bg-text/, 'the active dot is dark');

  photoRail.props.onIndexChange(2);
  tree = owner.render();
  photoRail = nodes(tree).find(node => node.type === 'PhotoRail');
  assert.equal(photoRail.props.index, 2, 'the tile slide index survives (was clamped to 1)');
  dots = nodes(tree).find(node => node.props?.['data-photo-dots']);
  assert.match(dots.props.children[2].props.className, /bg-text/, 'the tile dot is active on the tile slide');
  photoRail.props.onIndexChange(9);
  tree = owner.render();
  photoRail = nodes(tree).find(node => node.type === 'PhotoRail');
  assert.equal(photoRail.props.index, 2, 'an out-of-range index clamps to the tile, not past it');

  const visitor = mount('OutlineOverlay.tsx', {...base, owner: false, readOnly: true});
  tree = await visitor.flush();
  photoRail = nodes(tree).find(node => node.type === 'PhotoRail');
  assert.equal(photoRail.props.count, 2, 'a visitor gets no tile');
  dots = nodes(tree).find(node => node.props?.['data-photo-dots']);
  assert.equal(dots.props.children.length, 2, 'a visitor has one dot fewer');
  photoRail.props.onIndexChange(5);
  tree = visitor.render();
  photoRail = nodes(tree).find(node => node.type === 'PhotoRail');
  assert.equal(photoRail.props.index, 1, 'visitor index clamps to the last photo');

  // Desktop modal: the dots are phone-only so they never become a grid child of .desktop-post-content.
  const desktop = mount('OutlineOverlay.tsx', {...base, desktopModal: true, owner: true, readOnly: false});
  tree = await desktop.flush();
  assert.equal(nodes(tree).some(node => node.props?.['data-photo-dots']), false, 'desktop modal renders no dots under the rail');
  assert.equal(tree.type, 'div');
  assert.equal(tree.props.className, 'desktop-post-content');
  const directKids = (Array.isArray(tree.props.children) ? tree.props.children : [tree.props.children]).filter(Boolean);
  assert.equal(directKids.length, 2, 'desktop grid has exactly photo column and record column');
  assert.equal(directKids[0].type, 'div', 'multi-photo meals wrap thumb strip and PhotoRail in one column');
  const photoRailKid = nodes(directKids[0]).find(node => node.type === 'PhotoRail');
  assert.ok(photoRailKid, 'desktop layout keeps PhotoRail inside the photo column');
  const record = directKids.find(node => node.props?.className === 'desktop-post-record');
  assert.ok(record, 'the record is a direct grid child (right column)');
});

test('text-only owner meal: slide 0 (the card) and the tile both count, so dots and arrows work', async () => {
  const base = {initialized: true, postId: 'post-1', caption: 'text meal', eatenAt: '2026-12-17T12:00:00Z', status: 'ready', photo: null, items: [], slides: [], desktopModal: false};
  const owner = mount('OutlineOverlay.tsx', {...base, owner: true, readOnly: false});
  let tree = await owner.flush();
  let photoRail = nodes(tree).find(node => node.type === 'PhotoRail');
  assert.equal(photoRail.props.count, 2, 'the card slide plus the owner tile');
  assert.equal(photoRail.props.index, 0);
  let dots = nodes(tree).find(node => node.props?.['data-photo-dots']);
  assert.ok(dots, 'dots show for a text-only owner meal');
  assert.equal(dots.props.children.length, 2, 'one dot for the card and one for the tile');
  assert.match(dots.props.children[0].props.className, /bg-text/);
  photoRail.props.onIndexChange(1);
  tree = owner.render();
  photoRail = nodes(tree).find(node => node.type === 'PhotoRail');
  assert.equal(photoRail.props.index, 1, 'the owner can reach the tile');
  dots = nodes(tree).find(node => node.props?.['data-photo-dots']);
  assert.match(dots.props.children[1].props.className, /bg-text/, 'the tile dot is active');

  const visitor = mount('OutlineOverlay.tsx', {...base, owner: false, readOnly: true});
  tree = await visitor.flush();
  photoRail = nodes(tree).find(node => node.type === 'PhotoRail');
  assert.equal(photoRail.props.count, 1, 'a text-only visitor has the one card slide and no tile');
  assert.equal(nodes(tree).some(node => node.props?.['data-photo-dots']), false, 'one slide needs no dots');
});

test('photo navigation and about-photo labels follow media ids, not raw slide indices', () => {
  assert.match(meal, /detail\.mediaId[\s\S]*visibleSlides\.findIndex/);
  assert.match(meal, /removedPhotos/);
  assert.match(read('Thread.tsx'), /photoNumber\(composerMediaId\)/);
  assert.doesNotMatch(read('Thread.tsx'), /\(photoIndex\?\?0\)\+1/);
  assert.match(read('social/MealReplies.tsx'), /photoNumber\(composerMediaId\)/);
});

test('the feed card badge reads the clamped rail index, not the stale index', async () => {
  const slides = ['/a.jpg', '/b.jpg', '/c.jpg'].map((url, i) => ({id: `p${i + 1}`, url, kind: 'photo'}));
  const props = {slides: [...slides], caption: 'meal', postId: 'post-1', modelCommentId: null, fingerprint: null, nutrition: 'card', canAddNotEaten: false, onIndexChange: () => {}};
  const mounted = mount('Carousel.tsx', props);
  let tree = await mounted.flush();
  let photoRail = nodes(tree).find(node => node.type === 'PhotoRail');
  photoRail.props.onIndexChange(2);
  tree = mounted.render();
  const badge = () => nodes(tree).find(node => node.type === 'span' && node.props?.['aria-live'] === 'polite');
  assert.ok(badge(), 'badge shows on the last photo of three');
  props.slides = slides.slice(0, 2);
  tree = mounted.render();
  photoRail = nodes(tree).find(node => node.type === 'PhotoRail');
  assert.equal(photoRail.props.index, 1, 'the rail index clamps to the remaining photos');
  assert.ok(badge(), 'the badge stays while the clamped index catches up');
  assert.match(carousel, /railIndex<shown\.length/, 'the badge condition uses railIndex');
  assert.match(carousel, /Math\.min\(railIndex\+1,shown\.length\)/, 'the badge current number uses railIndex');
});

function mountRail(props) {
  const listeners = new Map();
  const element = {
    clientWidth: 300, scrollLeft: 0, calls: [],
    scrollTo(options) { this.calls.push(options); this.scrollLeft = options.left; },
    addEventListener(name, fn) { const list = listeners.get(name) ?? []; list.push(fn); listeners.set(name, list); },
    removeEventListener(name, fn) { const list = listeners.get(name) ?? []; listeners.set(name, list.filter(f => f !== fn)); },
    dispatch(name, event = {}) { for (const fn of [...(listeners.get(name) ?? [])]) fn(event); },
  };
  const slots = []; let cursor = 0, refCount = 0; const effects = [];
  const hooks = {
    useState(initial) { const i = cursor++; if (!(i in slots)) slots[i] = typeof initial === 'function' ? initial() : initial; return [slots[i], value => { slots[i] = typeof value === 'function' ? value(slots[i]) : value; }]; },
    useRef(initial) { const i = cursor++; if (!(i in slots)) slots[i] = refCount++ === 0 ? {current: element} : {current: initial}; return slots[i]; },
    useEffect(fn, deps) {
      const i = cursor++;
      const previous = slots[i];
      if (!previous || !deps || deps.length !== previous.deps.length || deps.some((value, j) => !Object.is(value, previous.deps[j]))) {
        slots[i] = {deps};
        effects.push(() => { previous?.cleanup?.(); const cleanup = fn(); slots[i].cleanup = typeof cleanup === 'function' ? cleanup : undefined; });
      }
    },
  };
  const winListeners = new Map();
  const exports = {};
  vm.runInNewContext(source('PhotoRail.tsx'), {
    exports, console, matchMedia: () => ({matches: true}),
    window: {addEventListener(n, fn) { winListeners.set(n, fn); }, removeEventListener(n, fn) { if (winListeners.get(n) === fn) winListeners.delete(n); }, dispatchEvent() {}},
    require(name) {
      if (name === 'react') return hooks;
      if (name === 'next-intl') return {useTranslations: () => key => key};
      if (name === 'react/jsx-runtime') return {jsx, jsxs: jsx, Fragment: 'fragment'};
      throw Error('Unexpected import ' + name);
    },
  });
  let tree;
  const render = () => { cursor = 0; refCount = 0; tree = exports.default(props); while (effects.length) effects.shift()(); return tree; };
  const railNode = () => nodes(tree).find(node => typeof node.props?.onScroll === 'function');
  return {
    render, element, get tree() { return tree; },
    get windowListeners() { return [...winListeners.keys()]; },
    button(label) { return nodes(tree).find(node => node.type === 'button' && node.props?.['aria-label'] === label); },
    reportScroll() { railNode().props.onScroll({currentTarget: element}); },
    key(event) { winListeners.get('keydown')?.(event); },
  };
}

test('PhotoRail: no arrows or key handlers; horizontal scroll moves it; a locked rail ignores scroll and wheel', () => {
  const seen = [];
  const props = {count: 4, index: 0, onIndexChange: value => seen.push(value), children: null};
  const r = mountRail(props);
  r.render();
  assert.equal(nodes(r.tree).some(node => node.type === 'button'), false, 'the rail renders no Previous/Next buttons');
  assert.equal(nodes(r.tree).some(node => typeof node.props?.onKeyDown === 'function'), false, 'the rail has no keydown handler');
  assert.deepEqual(r.windowListeners, [], 'the rail registers no window key listener');
  const railNode = () => nodes(r.tree).find(node => typeof node.props?.onScroll === 'function');
  assert.match(railNode().props.className, /overflow-x-auto/, 'unlocked rail scrolls horizontally');
  assert.equal(railNode().props.style, undefined, 'unlocked rail leaves touch scrolling on');
  // Desktop horizontal wheel/trackpad scroll reports the new slide through onScroll.
  r.element.scrollLeft = 300; r.reportScroll();
  r.element.scrollLeft = 900; r.reportScroll();
  assert.deepEqual(seen, [1, 3], 'onScroll reports each slide including the owner tile');
  // A parent index change (a photo removed, a clamped index) moves the rail.
  props.index = 2; r.render();
  assert.equal(r.element.calls.at(-1).left, 600, 'parent index sync scrolls the rail');
  assert.equal(r.element.calls.at(-1).behavior, 'auto');

  // Locked while drawing: horizontal scroll and wheel do nothing, touch is off.
  const locked = mountRail({count: 4, index: 0, locked: true, onIndexChange: value => seen.push(value), children: null});
  locked.render();
  const lockedRail = nodes(locked.tree).find(node => typeof node.props?.onScroll === 'function');
  assert.match(lockedRail.props.className, /overflow-x-hidden/, 'locked rail hides horizontal overflow');
  assert.equal(lockedRail.props.style.touchAction, 'none', 'locked rail stops touch panning');
  locked.element.scrollLeft = 300; locked.reportScroll();
  assert.deepEqual(seen, [1, 3], 'a locked rail ignores onScroll');
  let prevented = false;
  locked.element.dispatch('wheel', {deltaX: 40, preventDefault() { prevented = true; }});
  assert.equal(prevented, true, 'a locked rail blocks horizontal wheel scrolling');
  prevented = false;
  locked.element.dispatch('wheel', {deltaX: 0, preventDefault() { prevented = true; }});
  assert.equal(prevented, false, 'vertical wheel is not intercepted (deltaX 0)');
});

test('the detail page shows no Previous/Next buttons and no arrow-key navigation on phone or desktop', async () => {
  const slides = [{id: 'p1', url: '/a.jpg', kind: 'photo', width: 10, height: 10}, {id: 'p2', url: '/b.jpg', kind: 'photo', width: 10, height: 10}];
  const base = {initialized: true, postId: 'post-1', caption: 'meal', eatenAt: '2026-12-17T12:00:00Z', status: 'ready', photo: null, items: [], slides, owner: true, readOnly: false};
  for (const desktopModal of [false, true]) {
    const mounted = mount('OutlineOverlay.tsx', {...base, desktopModal});
    const tree = await mounted.flush();
    const buttons = nodes(tree).filter(node => node.type === 'button').map(node => node.props?.['aria-label']);
    assert.equal(buttons.some(label => label === 'previousSlide' || label === 'nextSlide'), false, 'no arrow buttons on ' + (desktopModal ? 'desktop' : 'phone'));
    assert.equal(mounted.windowListeners.includes('keydown'), false, 'no window arrow-key listener on ' + (desktopModal ? 'desktop' : 'phone'));
    const photoRail = nodes(tree).find(node => node.type === 'PhotoRail');
    assert.ok(photoRail, 'the detail page uses the shared swipe rail');
    assert.equal(photoRail.props.windowKeys, undefined, 'no windowKeys prop on ' + (desktopModal ? 'desktop' : 'phone'));
    assert.equal(photoRail.props.desktopArrows, undefined, 'no desktopArrows prop on ' + (desktopModal ? 'desktop' : 'phone'));
  }
});

test('outline geometry follows the photo actually shown (activePhoto), not the stale photo prop', async () => {
  const shown = {id: 'p1', url: '/a.jpg', kind: 'photo', width: 100, height: 200};
  const stale = {id: 'p0', url: '/old.jpg', kind: 'photo', width: 10, height: 10};
  const items = [{id: 'i1', name: 'Rice', portion_grams: 100, portion_text: '100 g', box: {left: 10, top: 10, right: 50, bottom: 50}, source: 'model'}];
  const mounted = mount('OutlineOverlay.tsx', {initialized: true, postId: 'post-1', caption: 'meal', eatenAt: '2026-12-17T12:00:00Z', status: 'ready', photo: stale, items, slides: [shown], desktopModal: false, owner: true, readOnly: false});
  const tree = await mounted.flush();
  const chip = nodes(tree).find(node => node.type === 'button' && /editItem/.test(node.props?.['aria-label'] ?? ''));
  assert.ok(chip, 'outline chip rendered');
  // phone width = height = 390: activePhoto 100x200 -> scale 1.95, offsetX 97.5, offsetY 0 (the stale 10x10 would give left 390, top 0).
  assert.equal(Math.round(parseFloat(chip.props.style.left)), Math.round(97.5 + 10 * 1.95));
  assert.equal(Math.round(parseFloat(chip.props.style.top)), Math.round(10 * 1.95));
});

test('slide 0 removal targets the first photo whichever slide is showing; the owner tile is last', () => {
  assert.match(meal, /const firstSlide=visibleSlides\[0\];/);
  assert.match(meal, /firstSlide\?\.kind==='photo'&&firstSlide\.id&&<div className="absolute bottom-3 left-3 z-20"/);
  assert.match(meal, /<PhotoRemoval postId=\{firstSlide\.postId\?\?postId\} mediaId=\{firstSlide\.id\} notEaten=\{Boolean\(firstSlide\.not_eaten\)\}/);
  assert.ok(!/PhotoRemoval[^>]*mediaId=\{selectedSlide/.test(meal), 'no removal bound to the selected slide');
  assert.match(meal, /const canReport=Boolean\(owner\)&&status==='ready'&&!readOnly;/);
  assert.match(meal, /const showTile=canReport;/);
  assert.match(meal, /\{showTile&&<button type="button" onClick=\{\(\)=>window\.dispatchEvent\(new CustomEvent\('open-entry',\{detail:\{entry:'camera',forPost:postId,notEaten:true\}\}\)\)\}/);
  assert.match(meal, /t\('addLeftoversPhoto'\)/);
  assert.match(meal, /const totalSlides=Math\.max\(1,visibleSlides\.length\)\+\(showTile\?1:0\)/);
  assert.match(meal, /\{!desktopModal&&totalSlides>1&&<div data-photo-dots/);
  assert.match(carousel, /!readOnly&&canAddNotEaten&&<button type="button" onClick=\{\(\)=>window\.dispatchEvent\(new CustomEvent\('open-entry',\{detail:\{entry:'camera',forPost:postId,notEaten:true\}\}\)\)\}/);
});
