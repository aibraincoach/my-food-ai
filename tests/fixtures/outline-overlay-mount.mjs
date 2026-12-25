import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

const read = name => readFileSync(new URL(`../../src/components/${name}`, import.meta.url), 'utf8');
const source = name =>
  ts.transpileModule(read(name), {
    compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX},
  }).outputText;
const jsx = (type, props) => ({type, props});
const turn = () => new Promise(resolve => setImmediate(resolve));

/** Minimal OutlineOverlay harness (from meal-page-photo-rail-1732.test.mjs). */
export function mountOutlineOverlay(props, modules = {}) {
  const slots = [];
  let cursor = 0;
  const effects = [];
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
    useContext() { cursor++; return null; },
    useMemo(fn) { cursor++; return fn(); },
    useCallback(fn) { cursor++; return fn; },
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
    'next-intl': {useLocale: () => 'en', useTranslations: () => key => key},
    'next/navigation': {useRouter: () => ({refresh() {}})},
    '@/i18n/display-error': {DisplayError: class extends Error {}},
    '@/i18n/format': {formatDate: value => value, formatNumber: (_l, value) => String(value), formatPortion: value => String(value), formatEnergy: value => String(value)},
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
  const exports = {};
  const eventTarget = {listeners: {}};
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
  vm.runInNewContext(source('OutlineOverlay.tsx'), {
    exports,
    Response,
    AbortController,
    console,
    window,
    CustomEvent: class CustomEvent {
      constructor(type, init) { this.type = type; this.detail = init?.detail; }
    },
    require(moduleName) {
      if (moduleName in base) return base[moduleName];
      throw Error('Unexpected import ' + moduleName);
    },
  });
  const render = () => { cursor = 0; return exports.default(props); };
  const flush = async () => {
    for (let n = 0; n < 6; n++) {
      while (effects.length) effects.shift()();
      await turn();
    }
    return render();
  };
  return {render, flush};
}

export function flattenNodes(tree) {
  if (!tree || typeof tree !== 'object') return [];
  if (Array.isArray(tree)) return tree.flatMap(flattenNodes);
  return [tree, ...flattenNodes(tree.props?.children)];
}