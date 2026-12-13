import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

const source = ts.transpileModule(
  readFileSync(new URL('../src/components/social/MealReactions.tsx', import.meta.url), 'utf8'),
  {compilerOptions: {module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022}},
).outputText;

function children(node) {
  if (Array.isArray(node)) return node.flatMap(children);
  if (typeof node !== 'object' || !node) return [];
  return [node, ...children(node.props?.children)];
}

test('meal reactions retry reads, keep photo likes idempotent, and preserve rejected drafts', async () => {
  const slots = [], effects = [], writes = [];
  const window = new EventTarget(), ref = {current: null};
  const jsx = (type, props) => ({type, props});
  const responses = [503, 200, 200];
  let cursor = 0, liked = false, rejectNext = false, mealFull = false, poll;
  const hooks = {
    useState(initial) {
      const i = cursor++;
      slots[i] ??= {value: initial};
      return [slots[i].value, value => {
        slots[i].value = typeof value === 'function' ? value(slots[i].value) : value;
      }];
    },
    useRef(initial) { return slots[cursor++] ??= {current: initial}; },
    useCallback(callback) { return slots[cursor++] ??= callback; },
    useEffect(effect, deps) {
      const i = cursor++;
      if (slots[i] && deps.every((value, j) => value === slots[i][j])) return;
      slots[i] = deps;
      effects.push(effect);
    },
    useImperativeHandle(target, create) { target.current = create(); },
  };
  const modules = {
    react: hooks,
    'react/jsx-runtime': {jsx, jsxs: jsx},
    'next/link': {default: 'link'},
    'next-intl': {useTranslations: () => key => key, useFormatter: () => ({number: String})},
    '@/components/ui/ActionButton': {ActionButton: 'button'},
    '@/components/ui/Icon': {Icon: 'icon'},
    '@/components/ui/Sheet': {Sheet: 'sheet'},
    '@/lib/auth/shared-return': {},
  };
  const exports = {};
  vm.runInNewContext(source, {
    exports, window, CustomEvent, AbortController,
    setTimeout: callback => { poll = callback; return 1; },
    clearTimeout() {},
    require: name => {
      assert.ok(modules[name], name);
      return modules[name];
    },
    fetch: async (url, options) => {
      if (url.includes('?status=')) return Response.json({code: 'moderation_refused'}, {status: 422});
      if (options.method === 'POST') {
        const action = JSON.parse(options.body);
        writes.push(action);
        if (mealFull) return Response.json({code: 'meal_comment_limit'}, {status: 409});
        if (rejectNext) return Response.json({code: 'rate_limited'}, {status: 429});
        if (action.kind === 'comment') return Response.json({id: 'pending'});
        liked = action.liked;
        return Response.json({ok: true});
      }
      const status = responses.shift();
      assert.ok(status, 'unexpected GET');
      return Response.json({
        liked_by_me: liked, like_count: Number(liked), comment_count: 0,
        can_write: true, comments: [], has_more: false,
      }, {status});
    },
  });

  const render = () => {
    cursor = 0;
    const nodes = children(exports.default({ref, postId: 'fixture', href: '/social/fixture', discussion: true}));
    for (const effect of effects.splice(0)) effect();
    return nodes;
  };
  const settle = () => new Promise(resolve => setImmediate(resolve));
  render();
  await settle();
  const alert = render().find(node => node.props.role === 'alert');
  assert.ok(alert);
  assert.ok(children(alert).some(node => node.props.children === 'loadFailed'));
  children(alert).find(node => node.type === 'button').props.onClick();
  await settle();
  const recovered = render();
  assert.ok(recovered.some(node => node.type === 'textarea'));
  assert.ok(!recovered.some(node => node.props.role === 'alert'));

  ref.current.like();
  ref.current.like();
  await settle();
  assert.ok(render().some(node => node.props['aria-pressed'] === true));
  ref.current.like();
  await settle();
  assert.deepEqual(writes, [{kind: 'like', liked: true}]);
  assert.deepEqual(responses, []);

  const find = (nodes, kind) => nodes.find(node => node.type === kind);
  const alerts = nodes => nodes.filter(node => node.props.role === 'alert').map(node => node.props.children);
  rejectNext = true;
  render().find(node => node.props['aria-pressed'] === true).props.onClick();
  await settle();
  let panel = render();
  assert.ok(panel.some(node => node.props['aria-pressed'] === true));
  assert.deepEqual(alerts(panel), ['likeLimit']);
  const draft = 'Keep my comment';
  find(panel, 'textarea').props.onChange({target: {value: draft}});
  find(render(), 'form').props.onSubmit({preventDefault() {}});
  await settle();
  panel = render();
  assert.deepEqual(alerts(panel), ['commentLimit']);
  assert.equal(find(panel, 'textarea').props.value, draft);

  rejectNext = false;
  responses.push(200, 200);
  find(panel, 'form').props.onSubmit({preventDefault() {}});
  await settle();
  panel = render();
  assert.equal(find(panel, 'textarea').props.readOnly, true);
  poll();
  await settle();
  panel = render();
  assert.deepEqual(alerts(panel), ['commentRefused']);
  assert.equal(find(panel, 'textarea').props.value, draft);
  assert.equal(find(panel, 'textarea').props.readOnly, false);
  mealFull = true;
  find(panel, 'form').props.onSubmit({preventDefault() {}});
  await settle();
  panel = render();
  assert.equal(find(panel, 'textarea').props.value, draft);
  assert.equal(find(panel, 'textarea').props.disabled, true);
  assert.equal(find(panel, 'form').props.children[1].props.disabled, true);
  assert.ok(panel.some(node => node.props.role === 'status' && node.props.children === 'mealCommentLimit'));
});
