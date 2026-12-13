import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

test('action button delays progress, keeps its label, and restores rest or shows completion', () => {
  const source = readFileSync(new URL('../src/components/ui/ActionButton.tsx', import.meta.url), 'utf8');
  const slots = [], effects = [];
  const exports = {};
  let cursor = 0, timer;
  const jsx = (type, props) => ({type, props});
  const react = {
    useState(value) {
      const i = cursor++;
      slots[i] ??= {value};
      return [slots[i].value, value => { slots[i].value = value; }];
    },
    useEffect(effect, deps) {
      const i = cursor++;
      if (slots[i]?.deps[0] === deps[0]) return;
      effects.push(() => {
        slots[i]?.cleanup?.();
        slots[i] = {deps, cleanup: effect()};
      });
    },
  };
  vm.runInNewContext(ts.transpileModule(source, {compilerOptions: {
    module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022,
  }}).outputText, {
    exports,
    require: name => ({
      react, 'react/jsx-runtime': {jsx, jsxs: jsx}, 'next-intl': {useTranslations: () => () => 'Loading…'},
    })[name],
    setTimeout: (invoke, delay) => { timer = {invoke, delay}; return 1; },
    clearTimeout: () => { timer = undefined; },
  });
  const render = props => {
    cursor = 0;
    const tree = exports.ActionButton({children: 'Copy link', doneLabel: 'Link copied', ...props});
    for (const effect of effects.splice(0)) effect();
    return tree.props.children.map(node => node.props);
  };

  let [button, status] = render({});
  assert.equal(button.disabled, false);
  assert.equal(button.children[0].props.children[1], 'Copy link');
  assert.equal(status.children, null);
  assert.match(button.className, /active:bg-/);
  [button, status] = render({pending: true});
  assert.equal(button.disabled, true);
  assert.equal(button['aria-busy'], true);
  assert.equal(status.children, null);
  assert.equal(timer.delay, 400);
  timer.invoke();
  [button, status] = render({pending: true});
  assert.equal(status.children, 'Loading…');
  assert.equal(button.children[0].props.children[1], 'Copy link');
  render({pending: false});
  [button, status] = render({});
  assert.equal(button.disabled, false);
  assert.equal(status.children, null);
  [button, status] = render({done: true});
  assert.equal(button.children[1].props['aria-hidden'], false);
  assert.equal(status.children, 'Link copied');
  [button] = render({disabled: true});
  assert.match(button.className, /opacity-40/);
});
