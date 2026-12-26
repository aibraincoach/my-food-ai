// #1852, #1950: the sign-in pages only ever show the app's own error sentences, in the person's language.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync, readdirSync} from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import {createTranslator} from 'next-intl';
import * as sharedReturn from '../src/lib/auth/shared-return.ts';
import {pendingHandle} from '../src/lib/auth/pending-handle.ts';
import {HANDLE_MAX_LENGTH} from '../src/lib/auth/handle.ts';
import * as entrySteps from '../src/lib/auth/entry-steps.ts';
import * as validEmail from '../src/lib/auth/valid-email.ts';
import * as errorCodes from '../src/lib/auth/error-codes.ts';
import english from '../messages/en.json' with {type: 'json'};
import japanese from '../messages/ja.json' with {type: 'json'};

const root = new URL('../', import.meta.url), MESSAGES = {en: english, ja: japanese}, LIE = 'Your account is locked. Call 555';
const jsx = (type, props) => ({type, props});
function load(path, locale) {
  const code = ts.transpileModule(readFileSync(new URL(path, root), 'utf8'), {compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX}}).outputText;
  const translate = namespace => createTranslator({locale, messages: MESSAGES[locale], namespace, onError(error) { throw error; }});
  const user = {id: 'person', user_metadata: {}};
  const real = {
    'react/jsx-runtime': {jsx, jsxs: jsx, Fragment: 'fragment'}, react: {Suspense: 'suspense', useState: value => [value, () => {}], useRef: current => ({current}), useTransition: () => [false, () => {}], useEffect() {}, useActionState: (_action, value) => [value, 'post']},
    'next-intl/server': {getTranslations: async namespace => translate(namespace)}, 'next-intl': {useTranslations: translate}, 'next/server': {connection: async () => {}},
    'next/navigation': {redirect(url) { throw Object.assign(Error('redirect'), {url}); }, unstable_rethrow() {}},
    '@/lib/auth/shared-return': sharedReturn, '@/lib/auth/pending-handle': {pendingHandle}, '@/lib/auth/handle': {HANDLE_MAX_LENGTH}, '@/lib/auth/error-codes': errorCodes,
    '@/lib/auth/entry-steps': entrySteps, '@/lib/auth/valid-email': validEmail, '@/lib/auth/remembered-email': {rememberedEmail: async () => null}, '@/lib/auth/entry-answer': {keptEntryAnswer: async () => null},
    '@/lib/auth/recovery-session': {recoverySession: () => true}, '@/lib/cancellation': {abortSignals: {timeout: () => undefined}},
    '@/lib/supabase/server': {createClient: async () => ({auth: {getUser: async () => ({data: {user}, error: null}), getClaims: async () => ({data: {claims: {}}, error: null})}})},
  };
  const exports = {};
  // Every other import is a visual piece: keep its name, so its text still shows up in the tree.
  vm.runInNewContext(code, {exports, FormData, require: name => real[name] ?? (/\/Entry(Form|Page)$/.test(name) ? load(`src/app/(auth)/_components/${name.split('/').at(-1)}.tsx`, locale) : new Proxy({}, {get: (_, key) => key === '__esModule' ? true : `${name}:${String(key)}`}))});
  return exports;
}
async function text(node) {
  if (node == null || typeof node === 'boolean') return '';
  if (Array.isArray(node)) return (await Promise.all(node.map(text))).join('\n');
  if (typeof node !== 'object') return String(node);
  if (typeof node.type === 'function') return text(await node.type(node.props));
  const {children, ...rest} = node.props ?? {};
  return [...Object.values(rest).filter(value => typeof value === 'string'), await text(children)].join('\n');
}
async function open(page, locale, query) {
  try { return {text: await text(load(`src/app/(auth)/${page}/page.tsx`, locale).default({searchParams: Promise.resolve(query)}))}; }
  catch (thrown) { if (thrown.message === 'redirect') return {url: thrown.url}; throw thrown; }
}
const PAGES = ['sign-in', 'sign-up', 'welcome', 'choose-handle', 'reset-password', 'new-password'];

for (const page of PAGES) test(`${page} never shows or passes on text somebody put in its address`, async () => {
  for (const locale of ['en', 'ja']) {
    const plain = await open(page, locale, {});
    for (const error of [LIE, '', 'Sign-in failed. Try again.', '<script>alert(1)</script>', 'x'.repeat(5000), 'toString', 'signIn', ['signinFailure', LIE], [LIE]]) {
      assert.deepEqual(await open(page, locale, {error}), plain, `${locale}: ${String(error).slice(0, 40)}`);
    }
  }
});

test('a real error shows its own sentence, in English and Japanese', async () => {
  for (const locale of ['en', 'ja']) for (const [page, error] of [['sign-in', 'signinFailure'], ['sign-up', 'unreachable'], ['choose-handle', 'takenHandle'], ['choose-handle', 'handleFailure'], ['reset-password', 'invalidReset'], ['reset-password', 'openAppForEmail'], ['new-password', 'passwordLength']]) {
    const shown = await open(page, locale, {error}), sentence = MESSAGES[locale].auth[error].split('{site}').filter(Boolean);
    for (const part of sentence) assert.ok(shown.text.includes(part), `${locale} ${page}: ${error}`);
    assert.doesNotMatch(shown.text, /\{site\}/);
  }
  assert.deepEqual(await open('welcome', 'en', {error: 'signinFailure', returnTo: '/people/alice'}), {url: sharedReturn.withSharedReturn('/sign-in?error=signinFailure', '/people/alice')});
});

test('every error has a sentence in both languages', () => {
  for (const error of errorCodes.AUTH_ERRORS) for (const locale of ['en', 'ja']) assert.equal(typeof MESSAGES[locale].auth[error], 'string', `${locale}: ${error}`);
});

test('only the shared helper puts an error in an address', () => {
  const writers = [];
  for (const file of readdirSync(new URL('src', root), {recursive: true})) {
    if (!/\.tsx?$/.test(file)) continue;
    const source = readFileSync(new URL(`src/${file}`, root), 'utf8').replaceAll("'/join?error=identity'", '');
    if (/[?&]error=|\}error=/.test(source)) writers.push(file);
  }
  assert.deepEqual(writers, ['lib/auth/error-codes.ts']);
});
