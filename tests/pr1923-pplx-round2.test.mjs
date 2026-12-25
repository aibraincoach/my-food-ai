import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import ts from 'typescript';
import {readFileSync} from 'node:fs';
import {threadVmRequire} from './fixtures/thread-vm-require.mjs';
import {mountOutlineOverlay, flattenNodes} from './fixtures/outline-overlay-mount.mjs';

const compile = (path, kind = ts.ScriptKind.TSX) =>
  ts.transpileModule(readFileSync(new URL(path, import.meta.url), 'utf8'), {
    compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX},
  }).outputText;

const jsx = {Fragment: 'Fragment', jsx: (type, props) => ({type, props}), jsxs: (type, props) => ({type, props})};
const turn = () => new Promise(r => setImmediate(r));

function makeFind(nodes) {
  const walk = node => {
    if (Array.isArray(node)) {
      for (const child of node) {
        const found = walk(child);
        if (found) return found;
      }
    } else if (node?.props) {
      if (nodes(node)) return node;
      return walk(node.props.children);
    }
    return null;
  };
  return walk;
}
const text = node =>
  Array.isArray(node) ? node.map(text).join('') : node?.props ? text(node.props.children) : typeof node === 'string' ? node : '';

test('SocialSettings defers denied push copy until client permission snapshot (hydration-safe)', async () => {
  const messages = JSON.parse(readFileSync(new URL('../messages/en.json', import.meta.url), 'utf8')).social;
  const source = readFileSync(new URL('../src/components/social/SocialSettings.tsx', import.meta.url), 'utf8');
  assert.match(source, /useSyncExternalStore\(subscribeReady,\(\)=>pushPermission\(\),\(\)=>undefined\)/);
  const exports = {};
  let index = 0;
  const cells = [];
  let rendering = false;
  let again = false;
  let hydrated = false;
  const effects = [];
  const state = initial => {
    const i = index++;
    if (!(i in cells)) cells[i] = typeof initial === 'function' ? initial() : initial;
    return [
      cells[i],
      v => {
        cells[i] = typeof v === 'function' ? v(cells[i]) : v;
        if (rendering) again = true;
      },
    ];
  };
  const NotificationShim = {permission: 'denied', requestPermission: async () => 'denied'};
  vm.runInNewContext(compile('../src/components/social/SocialSettings.tsx'), {
    exports,
    Notification: NotificationShim,
    fetch: async () => Response.json({}),
    require(name) {
      if (name === 'react') {
        return {
          useState: state,
          useEffect(fn, deps) {
            effects.push({fn, deps});
          },
          useSyncExternalStore(_sub, getSnapshot, getServerSnapshot) {
            return hydrated ? getSnapshot() : getServerSnapshot();
          },
        };
      }
      if (name === 'next/navigation') return {useRouter: () => ({refresh() {}})};
      if (name === 'next-intl') {
        return {
          useTranslations: () => (key, args = {}) =>
            Object.entries(args).reduce((s, [k, v]) => s.replaceAll(`{${k}}`, String(v)), messages[key] ?? key),
        };
      }
      if (name === 'react/jsx-runtime') return jsx;
      if (name === '@/components/ui/Button') return {Button: 'Button'};
      if (name === '@/components/ui/Sheet') return {Sheet: 'Sheet'};
      if (name === '@/components/ui/Icon') return {Icon: 'Icon'};
      if (name === './AudienceSheet') return {default: 'AudienceSheet', AudienceIcon: 'AudienceIcon'};
      throw Error(name);
    },
  });
  function render() {
    let tree;
    let attempts = 0;
    do {
      again = false;
      index = 0;
      rendering = true;
      tree = exports.default({
        defaultVisibility: 'only_me',
        mealCount: 0,
        groupSettings: {suggestions: true, notify: false},
      });
      rendering = false;
      assert.ok(++attempts < 10);
    } while (again);
    return tree;
  }
  const before = render();
  const blocked = messages.groupNotifyBlocked;
  assert.equal(text(before).includes(blocked), false, 'server snapshot must not show denied push copy on first paint');
  hydrated = true;
  const after = render();
  assert.equal(text(after).includes(blocked), true, 'client snapshot applies denied permission after hydration');
});

async function mountPresenceBeacon(session, fetchStatus = 401) {
  const fetchCalls = [];
  const intervals = [];
  const exports = {};
  vm.runInNewContext(compile('../src/components/AppPresenceBeacon.tsx'), {
    exports,
    fetch: async () => {
      fetchCalls.push(1);
      return {status: fetchStatus};
    },
    setInterval(fn, ms) {
      const id = intervals.length + 1;
      intervals.push({fn, ms, id, cleared: false});
      return id;
    },
    clearInterval(id) {
      const row = intervals.find(x => x.id === id);
      if (row) row.cleared = true;
    },
    document: {visibilityState: 'visible', addEventListener() {}, removeEventListener() {}},
    require(name) {
      if (name === 'react') return {useEffect: fn => fn()};
      if (name === '@/lib/supabase/client') {
        return {createClient: () => ({auth: {getSession: async () => ({data: {session}})}})};
      }
      if (name === '@/lib/meal-groups/app-presence') return {APP_OPEN_HEARTBEAT_MS: 100};
      throw Error(name);
    },
  });
  exports.default();
  await turn();
  await turn();
  return {fetchCalls, intervals};
}

test('AppPresenceBeacon skips guests, pings when signed in, and stops after 401', async () => {
  assert.equal((await mountPresenceBeacon(null)).fetchCalls.length, 0, 'no session => no presence POST');
  const signed = await mountPresenceBeacon({user: {id: 'user-1'}}, 401);
  assert.ok(signed.fetchCalls.length >= 1, 'signed-in visible tab triggers at least one POST');
  const count = signed.fetchCalls.length;
  for (const tick of signed.intervals.filter(i => !i.cleared)) tick.fn();
  await turn();
  assert.equal(signed.fetchCalls.length, count, '401 clears interval — timer ticks must not add POSTs');
});

function commentComposerStaticDeps(messages) {
  return name => {
    if (name === 'react/jsx-runtime') return jsx;
    if (name === 'next-intl') return {useTranslations: () => key => messages.thread?.[key] ?? key};
    if (name === '@/i18n/display-error') return {DisplayError: class extends Error {}};
    if (name === '@/i18n/api-error-text') return {useApiFailureText: () => () => 'api error'};
    if (name === 'next/navigation') return {useSearchParams: () => null};
    if (name === '@/components/PostHandle') return {usePostHandle: () => 'Owner'};
    if (name === '@/lib/ui/focus-comment') return {focusCommentField: () => {}};
    if (name === '@/components/VoiceRecorder') return {default: () => null};
    throw Error(name);
  };
}

async function postCommentViaComposer(props, commentText, {posts = [], posted = []} = {}) {
  const exports = {};
  let hook = 0;
  const cells = [];
  const messages = JSON.parse(readFileSync(new URL('../messages/en.json', import.meta.url), 'utf8'));
  vm.runInNewContext(compile('../src/components/CommentComposer.tsx'), {
    exports,
    fetch: async (_url, init) => {
      const body = JSON.parse(init.body);
      posts.push(body);
      const comment = {id: 'c1', author: 'user', body: commentText, media_id: null, created_at: '2026-01-01T00:00:00Z'};
      return Response.json({comment});
    },
    require(name) {
      if (name === 'react') {
        return {
          useState: initial => {
            const i = hook++;
            if (!(i in cells)) cells[i] = typeof initial === 'function' ? initial() : initial;
            return [cells[i], v => { cells[i] = typeof v === 'function' ? v(cells[i]) : v; }];
          },
          useEffect: () => {},
          useRef: v => ({current: v}),
        };
      }
      if (name === 'react/jsx-runtime') return jsx;
      if (name === 'next-intl') return {useTranslations: () => key => messages.thread?.[key] ?? key};
      if (name === '@/i18n/display-error') return {DisplayError: class extends Error {}};
      if (name === '@/i18n/api-error-text') return {useApiFailureText: () => () => 'api error'};
      if (name === 'next/navigation') return {useSearchParams: () => null};
      if (name === '@/components/PostHandle') return {usePostHandle: () => 'Owner'};
      if (name === '@/components/VoiceRecorder') return {default: () => null};
      if (name === '@/lib/ui/focus-comment') return {focusCommentField: () => {}};
      throw Error(name);
    },
  });
  const render = () => {
    hook = 0;
    return exports.default({
      ...props,
      onPosted: row => {
        posted.push(row);
      },
    });
  };
  let tree = render();
  flattenNodes(tree).find(n => n.props?.id === 'comment-field').props.onChange({target: {value: commentText}});
  tree = render();
  const form = flattenNodes(tree).find(n => typeof n.props?.onSubmit === 'function');
  await form.props.onSubmit({preventDefault() {}});
  await turn();
  return {post: posts[0], comment: posted[0]};
}

test('multi-photo meal owner clears photo tag in Thread and submits meal-wide comment', async () => {
  const messages = JSON.parse(readFileSync(new URL('../messages/en.json', import.meta.url), 'utf8'));
  const postId = '11111111-1111-4111-8111-111111111111';
  const photoA = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const photoB = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  const composerExports = {};
  let composerHook = 0;
  const composerCells = [];
  vm.runInNewContext(compile('../src/components/CommentComposer.tsx'), {
    exports: composerExports,
    fetch: async () => Response.json({}),
    require(name) {
      if (name === 'react') {
        return {
          useState: initial => {
            const i = composerHook++;
            if (!(i in composerCells)) composerCells[i] = typeof initial === 'function' ? initial() : initial;
            return [composerCells[i], v => { composerCells[i] = typeof v === 'function' ? v(composerCells[i]) : v; }];
          },
          useEffect: () => {},
          useRef: v => ({current: v}),
        };
      }
      return commentComposerStaticDeps(messages)(name);
    },
  });
  const CommentComposer = composerExports.default;
  const exports = {};
  let composerProps = null;
  let composerTree = null;
  const effectRuns = [];
  const postBodies = [];
  const postedComments = [];
  let hook = 0;
  const state = [];
  const windowShim = {
    listeners: {},
    addEventListener(type, fn) {
      (this.listeners[type] ??= []).push(fn);
    },
    removeEventListener(type, fn) {
      const list = this.listeners[type];
      if (list) this.listeners[type] = list.filter(f => f !== fn);
    },
    dispatchEvent(event) {
      for (const fn of this.listeners[event.type] ?? []) fn(event);
      return true;
    },
  };
  const document = Object.assign(new EventTarget(), {visibilityState: 'visible'});
  function createT(all, namespace) {
    const bag = all[namespace] ?? all;
    return (key, args = {}) =>
      Object.entries(args).reduce((s, [k, v]) => s.replaceAll(`{${k}}`, String(v)), bag[key] ?? key);
  }
  vm.runInNewContext(compile('../src/components/Thread.tsx'), {
    exports,
    window: windowShim,
    document,
    Event,
    CustomEvent,
    require: threadVmRequire(name => {
      if (name === 'react') {
        return {
          useState: initial => {
            const i = hook++;
            if (!(i in state)) state[i] = typeof initial === 'function' ? initial() : initial;
            return [state[i], v => { state[i] = typeof v === 'function' ? v(state[i]) : v; }];
          },
          useEffect: fn => effectRuns.push(fn),
          useCallback: fn => fn,
          useRef: v => ({current: v}),
        };
      }
      if (name === 'react/jsx-runtime') {
        return {
          ...jsx,
          jsx: (type, props) => {
            if (type === CommentComposer) {
              composerProps = props;
              composerTree = CommentComposer(props);
              return composerTree;
            }
            return jsx.jsx(type, props);
          },
          jsxs: (type, props) => {
            if (type === CommentComposer) {
              composerProps = props;
              composerTree = CommentComposer(props);
              return composerTree;
            }
            return jsx.jsxs(type, props);
          },
        };
      }
      if (name === 'next-intl') {
        const t = ns => Object.assign((key, args = {}) => createT(messages, ns)(key, args), {rich: () => null});
        return {useLocale: () => 'en', useTranslations: t};
      }
      if (name === 'next/navigation') return {useRouter: () => ({refresh() {}})};
      if (name === '@/i18n/format') return {formatNumber: (_l, n) => String(n)};
      if (name === '@/components/DetailSecondary') return {useDetailSecondary: () => null};
      if (name === '@/components/PostHandle') return {usePostHandle: () => 'Owner'};
      if (name === '@/components/useRemovalMenus') return {useRemovalMenus() {}};
      if (name === '@/components/CommentComposer') return {default: CommentComposer};
      if (name === '@/components/LocalTime') return {LocalTime: () => null};
      if (name.startsWith('@/components/')) return {default: () => null};
      if (name === '@/lib/supabase/client') {
        return {createClient: () => ({channel: () => ({on() { return this; }, subscribe() { return this; }}), removeChannel() {}})};
      }
      if (name === '@/lib/posts/timeline') return {readPostComments: async () => []};
      if (name === '@/lib/posts/correction-feedback') return {correctionFeedback: () => 'idle'};
      if (name === '@/lib/worker/failure-message') return {failureMessageKey: () => null};
      if (name === '@/lib/client/tab-return') return {onTabReturn: () => () => {}};
      if (name === '@/lib/client/feedback-batch') return {requestFeedback: async () => null};
      if (name === '@/lib/posts/delayed-action') return {delayAction: fn => fn()};
      return {};
    }),
  });
  const base = {
    postId,
    mealOwner: true,
    readOnly: false,
    initialComments: [],
    status: 'ready',
    initialized: true,
  };
  const renderThread = () => {
    hook = 0;
    return exports.default({...base, photoOrder: [photoA, photoB]});
  };
  renderThread();
  for (const fn of effectRuns) fn?.();
  assert.equal(composerProps.mediaId, photoA);
  assert.equal(composerProps.aboutPhotoLabel, createT(messages, 'thread')('aboutPhoto', {number: '1'}));
  windowShim.dispatchEvent(new CustomEvent('meal-photo-active', {detail: {postId, index: 1, mediaId: photoB}}));
  renderThread();
  assert.equal(composerProps.mediaId, photoB);
  assert.equal(composerProps.aboutPhotoLabel, createT(messages, 'thread')('aboutPhoto', {number: '2'}));
  const threadTree = renderThread();
  const clearBtn = flattenNodes(threadTree).find(n => n.type === 'button' && n.props?.onClick === composerProps.onClearMedia);
  assert.ok(clearBtn, 'clear-tag button wires onClearMedia while photo marked');
  clearBtn.props.onClick();
  renderThread();
  assert.equal(composerProps.mediaId, null);
  assert.equal(composerProps.aboutPhotoLabel, null);
  const {post, comment} = await postCommentViaComposer(
    {postId, mediaId: composerProps.mediaId, aboutPhotoLabel: composerProps.aboutPhotoLabel, onClearMedia: composerProps.onClearMedia},
    'meal-wide comment',
    {posts: postBodies, posted: postedComments},
  );
  assert.equal(post.text, 'meal-wide comment');
  assert.equal(Object.hasOwn(post, 'mediaId'), false, 'cleared tag must omit mediaId from POST JSON');
  assert.equal(comment?.media_id, null, 'submitted comment is meal-wide (media_id null)');
  state.length = 0;
  composerProps = null;
  effectRuns.length = 0;
  hook = 0;
  exports.default({...base, photoOrder: [photoA]});
  for (const fn of effectRuns) fn?.();
  hook = 0;
  exports.default({...base, photoOrder: [photoA]});
  assert.equal(composerProps?.onClearMedia, undefined, 'single-photo omits clear handler');
});

async function mountMealGroupListener({joinPostIds, eatenAt = null}) {
  const postId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
  const posts = [];
  let toastText = null;
  const listeners = new Map();
  const windowShim = {
    location: {search: ''},
    addEventListener(type, fn) {
      listeners.set(type, fn);
    },
    removeEventListener(type) {
      listeners.delete(type);
    },
    dispatchEvent(event) {
      listeners.get(event.type)?.(event);
      return true;
    },
  };
  const exports = {};
  let hook = 0;
  const cells = [];
  const effects = [];
  const cleanups = [];
  vm.runInNewContext(compile('../src/components/MealGroupSuggest.tsx'), {
    exports,
    window: windowShim,
    CustomEvent,
    URLSearchParams,
    fetch: async (url, init = {}) => {
      const u = String(url);
      if (init.method === 'POST') {
        posts.push(JSON.parse(init.body));
        return Response.json({ok: true});
      }
      if (u.includes('/api/meal-groups?') && u.includes('postId')) {
        return Response.json({
          ok: true,
          action: 'join',
          groupId: 'gggggggg-gggg-4ggg-8ggg-gggggggggggg',
          postIds: joinPostIds,
          alreadyJoined: joinPostIds.length > 0,
        });
      }
      return Response.json({ok: true, action: 'none'});
    },
    require(name) {
      if (name === 'react') {
        return {
          useState: initial => {
            const i = hook++;
            if (!(i in cells)) cells[i] = typeof initial === 'function' ? initial() : initial;
            return [cells[i], v => { cells[i] = typeof v === 'function' ? v(cells[i]) : v; }];
          },
          useEffect: fn => {
            effects.push(() => {
              const c = fn();
              if (typeof c === 'function') cleanups.push(c);
            });
          },
          useCallback: fn => fn,
          useRef: v => ({current: v}),
        };
      }
      if (name === 'react/jsx-runtime') return jsx;
      if (name === 'next-intl') return {useLocale: () => 'en', useTranslations: () => (key, args = {}) => JSON.stringify({key, args})};
      if (name === 'next/navigation') return {useRouter: () => ({refresh() {}}), usePathname: () => `/posts/${postId}`};
      if (name === '@/lib/supabase/client') {
        return {
          createClient: () => ({
            from: () => ({
              select() { return this; },
              eq() { return this; },
              async maybeSingle() {
                return {data: eatenAt === undefined ? null : {eaten_at: eatenAt}, error: null};
              },
            }),
          }),
        };
      }
      if (name === '@/components/ui/Button') return {Button: 'button'};
      if (name === '@/components/ui/Sheet') return {Sheet: 'sheet'};
      if (name === '@/components/UndoToast') {
        return {
          default({text}) {
            toastText = text;
            return null;
          },
        };
      }
      if (name === '@/components/LocalTime') return {deviceTimeZone: () => 'UTC', useLocalTime: from => (from ? '9:00' : '')};
      if (name === '@/lib/meal-groups/group-display') return {formatDayTotalLine: () => ''};
      throw Error(name);
    },
  });
  hook = 0;
  exports.default();
  for (const run of effects) run();
  windowShim.dispatchEvent(new CustomEvent('post-ready', {detail: {id: postId}}));
  for (let i = 0; i < 8; i++) await turn();
  const joinedCell = cells.find(c => c && typeof c === 'object' && c.postId === postId && typeof c.mealFrom === 'string');
  hook = 0;
  exports.default();
  for (const fn of cleanups) fn?.();
  return {posts, toastText, joinedCell};
}

test('MealGroupSuggest join ignores empty postIds and does not fabricate eaten_at', async () => {
  const empty = await mountMealGroupListener({joinPostIds: []});
  assert.equal(empty.posts.some(b => b.action === 'join'), false, 'empty postIds must not POST join');
  const missing = await mountMealGroupListener({joinPostIds: ['cccccccc-cccc-4ccc-8ccc-cccccccccccc'], eatenAt: null});
  assert.equal(missing.posts.some(b => b.action === 'join'), false, 'alreadyJoined skips join POST');
  assert.equal(missing.joinedCell?.mealFrom, '', 'missing eaten_at leaves mealFrom empty instead of fabricating now()');
  const toastShowsDash = String(missing.toastText ?? '').includes('—') || (missing.joinedCell?.mealFrom === '' && missing.toastText === null);
  assert.equal(toastShowsDash, true, 'joined toast path accepts empty mealFrom (renders em dash via useLocalTime)');
  const listenerSource = readFileSync(new URL('../src/components/MealGroupSuggest.tsx', import.meta.url), 'utf8');
  assert.doesNotMatch(listenerSource, /return new Date\(\)\.toISOString\(\)/);
});

test('OutlineOverlay thumb strip renders per-photo aria-label and toggles aria-current with active slide', async () => {
  const post = JSON.parse(readFileSync(new URL('../messages/en.json', import.meta.url), 'utf8')).post;
  const slides = [
    {id: 'p1111111-1111-4111-8111-111111111111', url: '/a.jpg', kind: 'photo', width: 10, height: 10, previewUrl: '/a-thumb.jpg'},
    {id: 'p2222222-2222-4222-8222-222222222222', url: '/b.jpg', kind: 'photo', width: 10, height: 10, previewUrl: '/b-thumb.jpg'},
  ];
  const mounted = mountOutlineOverlay({
    initialized: true,
    postId: 'post-1',
    caption: 'meal',
    eatenAt: '2026-12-17T12:00:00Z',
    status: 'ready',
    photo: null,
    items: [],
    slides,
    desktopModal: false,
    owner: true,
    readOnly: false,
  }, {
    'next-intl': {
      useLocale: () => 'en',
      useTranslations: ns => (key, args = {}) => {
        if (ns === 'post' && key === 'mealPhotoNumber') {
          return post.mealPhotoNumber.replace('{number}', String(args.number ?? ''));
        }
        return `${ns}.${key}`;
      },
    },
  });
  const tree = await mounted.flush();
  const thumbs = flattenNodes(tree).filter(n => n.type === 'button' && /^Meal photo \d+$/.test(n.props?.['aria-label'] ?? ''));
  assert.equal(thumbs.length, 2, 'two photo thumb buttons');
  assert.equal(thumbs[0].props['aria-label'], 'Meal photo 1');
  assert.equal(thumbs[1].props['aria-label'], 'Meal photo 2');
  assert.equal(thumbs[0].props['aria-current'], 'true');
  assert.equal(thumbs[1].props['aria-current'], undefined);
  const photoRail = flattenNodes(tree).find(n => n.type === 'PhotoRail');
  photoRail.props.onIndexChange(1);
  const tree2 = mounted.render();
  const thumbs2 = flattenNodes(tree2).filter(n => n.type === 'button' && /^Meal photo \d+$/.test(n.props?.['aria-label'] ?? ''));
  assert.equal(thumbs2[0].props['aria-label'], 'Meal photo 1');
  assert.equal(thumbs2[1].props['aria-label'], 'Meal photo 2');
  assert.equal(thumbs2[1].props['aria-current'], 'true');
  assert.equal(thumbs2[0].props['aria-current'], undefined);
  photoRail.props.onIndexChange(0);
  const tree3 = mounted.render();
  const thumbs3 = flattenNodes(tree3).filter(n => n.type === 'button' && /^Meal photo \d+$/.test(n.props?.['aria-label'] ?? ''));
  assert.equal(thumbs3[0].props['aria-current'], 'true');
  assert.equal(thumbs3[1].props['aria-current'], undefined);
});

test('meal-photo-go listener deps and dead photoIndex removal', () => {
  const overlay = readFileSync(new URL('../src/components/OutlineOverlay.tsx', import.meta.url), 'utf8');
  assert.match(overlay, /meal-photo-active[\s\S]*\}, \[postId, railIndex/);
  assert.match(overlay, /meal-photo-go[\s\S]*\}, \[postId, visibleSlides\]/);
  assert.doesNotMatch(readFileSync(new URL('../src/components/Thread.tsx', import.meta.url), 'utf8'), /photoIndex/);
  assert.doesNotMatch(readFileSync(new URL('../src/components/social/MealReplies.tsx', import.meta.url), 'utf8'), /photoIndex/);
});