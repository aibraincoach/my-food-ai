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
    '@/lib/media/near-viewport': {observeNearViewport: () => () => {}},
    '@/components/useRemovalMenus': {useRemovalMenus: () => ({})},
    '@/components/UndoToast': {default: 'UndoToast'},
    '@/lib/nutrition/totals': {toNumber: value => Number(value) || 0, hasNutrientTrace: () => false},
    '@/components/PhotoRemoval': {default: 'PhotoRemoval'},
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
    '@/components/PostHandle': {usePostHandle: () => 'owner'},
    ...modules,
  };
  const exports = {};
  vm.runInNewContext(source(name), {exports, Response, AbortController, console, window: {addEventListener() {}, removeEventListener() {}, dispatchEvent() {}}, CustomEvent: class {}, require(moduleName) {
    if (moduleName in base) return base[moduleName];
    throw Error('Unexpected import ' + moduleName + ' in ' + name);
  }});
  const render = () => { cursor = 0; return exports.default(props); };
  const flush = async () => { for (let n = 0; n < 6; n++) { while (effects.length) effects.shift()(); await turn(); } return render(); };
  return {render, flush};
}

test('one rail implementation: the feed card and the meal page both use PhotoRail, and neither keeps its own rail or arrows', () => {
  assert.match(carousel, /import PhotoRail from '@\/components\/PhotoRail'/);
  assert.match(meal, /import PhotoRail from '@\/components\/PhotoRail'/);
  assert.match(carousel, /<PhotoRail count=\{totalSlides\} index=\{railIndex\} onIndexChange=\{changeIndex\}/);
  assert.match(meal, /<PhotoRail count=\{totalSlides\} index=\{railIndex\} onIndexChange=\{setSlide\} locked=\{drawing\} label=\{t\('mealPhotos'\)\} windowKeys=\{desktopModal\}>/);
  // The scroll-snap row and the desktop Previous/Next buttons live only in PhotoRail.
  assert.match(rail, /snap-x snap-mandatory/);
  assert.ok(!/snap-x/.test(carousel), 'Carousel has no rail of its own');
  assert.ok(!/snap-x/.test(meal), 'meal page has no rail of its own');
  assert.ok(!/previousSlide|nextSlide/.test(carousel), 'no meal-card arrows outside the shared rail');
  assert.ok(!/previousSlide|nextSlide/.test(meal), 'no meal-page arrows outside the shared rail');
  assert.ok(!/addEventListener\('keydown'/.test(meal), 'arrow keys live only in PhotoRail');
  assert.match(rail, /addEventListener\('keydown'/, 'PhotoRail owns the arrow keys');
  // Phone: the arrows are desktop-only, as on the feed card.
  assert.match(rail, /hidden size-8 .* desktop:flex/);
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
  assert.equal(directKids[0].type, 'PhotoRail', 'the rail is the first grid child (photo column)');
  const record = directKids.find(node => node.props?.className === 'desktop-post-record');
  assert.ok(record, 'the record is a direct grid child (right column)');
  assert.equal(directKids.filter(node => node.type === 'PhotoRail').length, 1);
  assert.equal(directKids.findIndex(node => node === record), 1, 'the record is the second grid child');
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

test('rapid Next/Previous clicks stack on the pending target in PhotoRail', () => {
  assert.match(rail, /const target = useRef<number \| null>\(null\)/);
  assert.match(rail, /const base = target\.current \?\? index;/);
  assert.match(rail, /target\.current = next;/);
  assert.match(rail, /if \(target\.current !== null && index === target\.current\) target\.current = null;/);
});

test('slide 0 removal targets the first photo whichever slide is showing; the owner tile is last', () => {
  assert.match(meal, /const firstSlide=visibleSlides\[0\];/);
  assert.match(meal, /firstSlide\?\.kind==='photo'&&firstSlide\.id&&<div className="absolute bottom-3 left-3 z-20"/);
  assert.match(meal, /<PhotoRemoval postId=\{postId\} mediaId=\{firstSlide\.id\} notEaten=\{Boolean\(firstSlide\.not_eaten\)\}/);
  assert.ok(!/PhotoRemoval[^>]*mediaId=\{selectedSlide/.test(meal), 'no removal bound to the selected slide');
  assert.match(meal, /const showTile=Boolean\(owner\)&&status==='ready'&&!readOnly;/);
  assert.match(meal, /\{showTile&&<button type="button" onClick=\{\(\)=>window\.dispatchEvent\(new CustomEvent\('open-entry',\{detail:\{entry:'camera',forPost:postId,notEaten:true\}\}\)\)\}/);
  assert.match(meal, /t\('addLeftoversPhoto'\)/);
  assert.match(meal, /const totalSlides=Math\.max\(1,visibleSlides\.length\)\+\(showTile\?1:0\)/);
  assert.match(meal, /\{!desktopModal&&totalSlides>1&&<div data-photo-dots/);
  assert.match(carousel, /!readOnly&&canAddNotEaten&&<button type="button" onClick=\{\(\)=>window\.dispatchEvent\(new CustomEvent\('open-entry',\{detail:\{entry:'camera',forPost:postId,notEaten:true\}\}\)\)\}/);
});
