import * as errorCodes from '../src/lib/auth/error-codes.ts';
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
      // No translations: callers pass the busy label, so the button works in
      // every client message scope (the auth layout has no post namespace).
      react, 'react/jsx-runtime': {jsx, jsxs: jsx},
    })[name],
    setTimeout: (invoke, delay) => { timer = {invoke, delay}; return 1; },
    clearTimeout: () => { timer = undefined; },
  });
  const render = props => {
    cursor = 0;
    const tree = exports.ActionButton({children: 'Copy link', doneLabel: 'Link copied', busyLabel: 'Loading…', ...props});
    for (const effect of effects.splice(0)) effect();
    return tree.props.children.map(node => node.props);
  };

  let [button, status] = render({});
  assert.equal(button.disabled, false);
  assert.equal(button.children.props.children[0].props.children[1], 'Copy link');
  assert.equal(status.children, null);
  assert.match(button.className, /active:bg-/);
  let clicks = 0;
  [button, status] = render({pending: true, onClick: () => clicks++});
  // Working keeps focus (no native disabled) but can't be tapped twice.
  assert.equal(button.disabled, false);
  assert.equal(button['aria-disabled'], true);
  assert.equal(button['aria-busy'], true);
  let prevented = false;
  button.onClick({preventDefault: () => { prevented = true; }});
  assert.equal(clicks, 0);
  assert.equal(prevented, true);
  assert.equal(status.children, null);
  assert.equal(timer.delay, 400);
  timer.invoke();
  [button, status] = render({pending: true});
  assert.equal(status.children, 'Loading…');
  assert.equal(button.children.props.children[0].props.children[1], 'Copy link');
  render({pending: false});
  [button, status] = render({});
  assert.equal(button.disabled, false);
  assert.equal(status.children, null);
  [button, status] = render({done: true});
  assert.equal(button.children.props.children[1].props['aria-hidden'], false);
  assert.equal(status.children, 'Link copied');
  [button] = render({disabled: true});
  assert.match(button.className, /opacity-40/);
  assert.equal(button.disabled, true);
  [button] = render({onClick: () => clicks++});
  button.onClick({preventDefault() {}});
  assert.equal(clicks, 1);
});

test('Follow is the drawn dark 44 px button; only Requested is outlined', () => {
  const source = readFileSync(new URL('../src/components/social/PersonProfile.tsx', import.meta.url), 'utf8');
  const follow = source.match(/<ActionButton(?:(?!<\/ActionButton>).)*?\{t\('actions\.request'\)\}<\/ActionButton>/s)?.[0];
  assert.ok(follow, 'Follow ActionButton missing');
  assert.doesNotMatch(follow, /variant=/);
  // Round 45: Follow and Share profile share the profile action style (44 px, 14 px semibold).
  assert.match(follow, /className=\{profileActionClass\}/);
  const style = readFileSync(new URL('../src/components/ui/profileAction.ts', import.meta.url), 'utf8');
  assert.match(style, /(?<![\w-])h-11!/);
  assert.match(style, /(?<![\w-])min-h-11!/);
  assert.match(style, /text-\[14px\]!/);
  assert.match(style, /font-semibold/);
});

test('callers pass an existing busy label; the sign-in page passes it from the server', () => {
  const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
  assert.doesNotMatch(read('src/components/ui/ActionButton.tsx'), /next-intl/);
  for (const path of ['src/components/MealShare.tsx', 'src/components/social/PersonProfile.tsx', 'src/app/(auth)/_components/EmailSignInForm.tsx'])
    assert.match(read(path), /<ActionButton[^]*?busyLabel=/, path);
  const page = read('src/app/(auth)/sign-in/page.tsx');
  assert.match(page, /busyLabel=\{[a-zA-Z]+\('loading'\)\}/);
  assert.match(page, /key=\{error/);
});

test('sign-in stays locked through a redirect, however Next settles it, and only a failure unlocks it', async () => {
  const source = readFileSync(new URL('../src/app/(auth)/_components/EmailSignInForm.tsx', import.meta.url), 'utf8');
  const REDIRECT = Symbol('redirect');
  let outcome, calls = 0, cursor = 0, banner;
  const slots = [], refs = [];
  const jsx = (type, props) => ({type, props});
  const modules = {
    'react/jsx-runtime': {jsx, jsxs: jsx},
    react: {
      useState: value => {const i = cursor++; if (!(i in slots)) slots[i] = value; return [slots[i], next => {slots[i] = next; banner = next;}];},
      useRef: value => {const i = cursor++; return refs[i] ??= {current: value};},
      // React's transition receives the rethrown redirect; Next turns it into navigation.
      useTransition: () => [false, run => {run().catch(thrown => {if (thrown !== REDIRECT) throw thrown;});}],
    },
    'next-intl': {useTranslations: () => key => key},
    'next/link': {default: 'a'},
    'next/navigation': {unstable_rethrow: thrown => {if (thrown === REDIRECT) throw thrown;}},
    '@/lib/auth/error-codes':errorCodes,'@/lib/auth/actions': {signIn: 'signIn', signInWithFeedback: async () => {calls++; return outcome();}},
    '@/components/HCaptcha': {default: 'captcha'}, '@/components/ui/ActionButton': {ActionButton: 'button'},
    './AuthField': {AuthField: 'field'}, './AuthPieces': {AuthErrorBanner: 'alert'},
  };
  const exports = {};
  vm.runInNewContext(ts.transpileModule(source, {compilerOptions: {module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022}}).outputText,
    {exports, require: name => modules[name], FormData: class {}});
  const submit = async () => {cursor = 0; const form = exports.default({busyLabel: 'busy'}); form.props.onSubmit({preventDefault() {}, currentTarget: {}}); await new Promise(resolve => setTimeout(resolve, 0));};
  const fresh = () => {slots.length = 0; refs.length = 0; calls = 0; banner = undefined;};
  for (const [label, settle] of [['resolves', () => undefined], ['rejects with the redirect', () => {throw REDIRECT;}]]) {
    fresh(); outcome = settle;
    await submit().catch(() => {}); await submit().catch(() => {});
    assert.equal(calls, 1, `a redirect that ${label} keeps the form locked`);
    assert.equal(banner, undefined, `a redirect that ${label} shows no failure`);
  }
  fresh(); outcome = () => 'Wrong email or password';
  await submit(); assert.equal(banner, 'Wrong email or password'); await submit();
  assert.equal(calls, 2, 'a returned failure unlocks the form');
  fresh(); outcome = () => {throw Error('network');};
  await submit(); assert.equal(banner, 'signinFailure'); await submit();
  assert.equal(calls, 2, 'a thrown failure unlocks the form');
});
