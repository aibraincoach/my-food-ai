// #1735 Part 2: the one How it works page at /how-it-works (and /profile/about redirects to it).
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import ts from 'typescript';
import {readFileSync, existsSync} from 'node:fs';
import {NextRequest} from 'next/server.js';
import * as returns from '../src/lib/auth/shared-return.ts';
import {buildReadyMessage} from '../src/lib/push/ready-message.ts';
import * as format from '../src/i18n/format.ts';
import {middleware} from '../src/middleware.ts';

const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const messages = {
  en: JSON.parse(read('messages/en.json')),
  ja: JSON.parse(read('messages/ja.json')),
};
const jsx = (type, props) => ({type, props: props ?? {}});

function transpile(source, path) {
  const parsed = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  assert.equal(parsed.parseDiagnostics.length, 0, 'Actual module must parse: ' + path);
  return ts.transpileModule(source, {compilerOptions: {module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022}}).outputText;
}
function runModule(path, deps, code = transpile(read(path), path)) {
  const exports = {};
  vm.runInNewContext(code, {exports, URL, Intl, console: {error() {}}, require(name) { assert.ok(name in deps, 'Unexpected dependency ' + name + ' in ' + path); return deps[name]; }});
  return exports;
}
function legalContentFixture() {
  const deps = {
    '../../../messages/en.json': {default: messages.en},
    '../../../messages/ja.json': {default: messages.ja},
    '@/lib/brand': {APP_NAME: 'No Excuses Food App'},
  };
  return runModule('src/lib/legal/content.ts', deps);
}
function clientFixture() {
  const deps = {
    'next/link': {default: 'a'},
    react: {
      createContext: () => ({Provider: ({children}) => children}),
      useContext: () => '',
      useState: initial => [initial, () => {}],
      useEffect: () => {},
    },
    'react/jsx-runtime': {jsx, jsxs: jsx},
    '@/lib/auth/shared-return': returns,
  };
  return runModule('src/components/how-it-works/HowItWorksClient.tsx', deps);
}
function pageFixture(locale, signedIn) {
  const deps = {
    'react/jsx-runtime': {jsx, jsxs: jsx},
    react: {Suspense: 'suspense'},
    'next/link': {default: 'a'},
    'next/server': {connection: async () => {}},
    'next-intl/server': {
      getLocale: async () => locale,
      getTranslations: async arg => {
        const ns = typeof arg === 'string' ? arg : arg.namespace;
        const dictionary = messages[locale][ns];
        assert.ok(dictionary, 'namespace ' + ns);
        return (key, values = {}) => {
          assert.ok(key in dictionary, ns + '.' + key);
          return dictionary[key].replace(/\{(\w+)\}/g, (_, name) => (name in values ? String(values[name]) : '{' + name + '}'));
        };
      },
    },
    '@/lib/brand': {APP_NAME: 'No Excuses Food App'},
    '@/lib/push/ready-message': {buildReadyMessage},
    '@/lib/legal/content': legalContentFixture(),
    '@/lib/supabase/server': {createClient: async () => ({auth: {getUser: async () => ({data: {user: signedIn ? {id: 'verified', is_anonymous: false} : null}, error: null})}})},
    '@/lib/auth/shared-return': returns,
    '@/i18n/format': format,
    '@/components/ui/Icon': {Icon: 'icon'},
    '@/components/BrandMark': {BrandMark: 'brand-mark'},
    '@/app/(tabs)/layout': {default: 'tabs-layout'},
    '@/components/how-it-works/HowItWorksClient': clientFixture(),
  };
  const pageModule = runModule('src/app/(auth)/how-it-works/page.tsx', deps);
  return {module: pageModule, deps};
}
async function expand(node) {
  if (Array.isArray(node)) return (await Promise.all(node.map(expand))).flat();
  if (node == null || typeof node !== 'object') return node;
  if (typeof node.type === 'function') return expand(await node.type(node.props));
  return {...node, props: {...node.props, children: await expand(node.props.children)}};
}
function nodes(tree) { return Array.isArray(tree) ? tree.flatMap(nodes) : tree && typeof tree === 'object' ? [tree, ...nodes(tree.props.children)] : []; }
function text(tree) { return Array.isArray(tree) ? tree.map(text).join('') : tree && typeof tree === 'object' ? text(tree.props.children) : String(tree ?? ''); }

async function render(locale, signedIn, searchParams = {}) {
  const {module} = pageFixture(locale, signedIn);
  return expand(module.default({searchParams: Promise.resolve(searchParams)}));
}

test('/profile/about redirects to the one How it works page, signed in or out, keeping the language', async () => {
  assert.equal(existsSync(new URL('../src/app/(tabs)/profile/about/page.tsx', import.meta.url)), false, 'the old About page is deleted');
  for (const path of ['/profile/about', '/profile/about?lang=ja']) {
    const response = await middleware(new NextRequest('https://app.invalid' + path));
    assert.equal(response.status, 308);
    const location = new URL(response.headers.get('location'));
    assert.equal(location.pathname, '/how-it-works');
    assert.equal(location.search, path.includes('lang=ja') ? '?lang=ja' : '');
  }
  assert.match(read('src/app/(tabs)/profile/page.tsx'), /href="\/how-it-works"[^>]*>\{t\("about"\)\}/);
});

for (const locale of ['en', 'ja']) for (const signedIn of [false, true]) test(`How it works renders the drawn page ${locale} ${signedIn ? 'signed in' : 'signed out'}`, async () => {
  const dictionary = messages[locale];
  const tree = await render(locale, signedIn);
  const all = nodes(tree);
  const body = text(tree);
  assert.equal(text(all.find(node => node.type === 'h1')), dictionary.howItWorks.headline);
  for (const key of ['methodTitle', 'whyTitle', 'trustTitle', 'differentTitle', 'startTitle']) {
    assert.ok(all.some(node => node.type === 'h2' && text(node) === dictionary.howItWorks[key]), key);
  }
  assert.equal(all.filter(node => node.type === 'tabs-layout').length, signedIn ? 1 : 0);
  const links = all.filter(node => node.type === 'a').map(node => ({href: node.props.href, label: text(node)}));
  for (const href of [`/how-it-works?lang=${locale}`, `/about?lang=${locale}`, `/contact?lang=${locale}`, `/privacy?lang=${locale}`, `/terms?lang=${locale}`, '/api']) {
    assert.ok(links.some(link => link.href === href), 'footer link ' + href);
  }
  assert.ok(links.some(link => link.label === 'English' && link.href === '/how-it-works?lang=en'));
  assert.ok(links.some(link => link.label === '日本語' && link.href === '/how-it-works?lang=ja'));
  assert.ok(links.some(link => link.label === dictionary.howItWorks.agentGuideLink && link.href === '/agents/guide'));
  if (signedIn) {
    assert.ok(all.some(node => node.type === 'button' && text(node) === dictionary.howItWorks.logMeal), 'Log a meal opens the composer');
    assert.ok(links.some(link => link.href === '/profile'), 'back arrow to Profile');
    assert.equal(links.some(link => String(link.href).startsWith('/sign-up') || String(link.href).startsWith('/sign-in')), false);
  } else {
    const signUp = links.filter(link => link.label === dictionary.howItWorks.createAccount);
    assert.ok(signUp.length >= 2, 'Create an account at the top and the end');
    for (const link of signUp) assert.equal(link.href, `/sign-up?lang=${locale}&returnTo=%2Fhow-it-works`);
    for (const link of links.filter(link => link.label === dictionary.howItWorks.signIn)) assert.equal(link.href, `/sign-in?lang=${locale}&returnTo=%2Fhow-it-works`);
    assert.ok(!all.some(node => node.type === 'button' && text(node) === dictionary.howItWorks.logMeal));
  }
  // The notification picture is what buildReadyMessage returns: the food and numbers on one line, empty body.
  const readyMessage = buildReadyMessage({locale, items: [{name: dictionary.howItWorks.notificationTitle}], totals: {calories: 496, protein_g: 24}});
  assert.ok(body.includes(readyMessage.title), 'the picture shows the exact ready-push title');
  assert.ok(!body.includes(dictionary.push.calories.replace('{value}', '496') + ' ' + dictionary.push.protein.replace('{value}', '24')) || readyMessage.body.length > 0, 'no separate numbers line unless the live body has one');
  assert.ok(body.includes(locale === 'ja' ? '496 kcal · たんぱく質 24 g' : '496 kcal · 24 g protein'));
  // Corrected claims: the app's own source line, not the drawn USDA-only sentence.
  assert.ok(body.includes(dictionary.about.source));
  assert.ok(body.includes(dictionary.about.modelsTitle));
  assert.ok(body.includes(dictionary.about.modelNote));
  assert.ok(body.includes(dictionary.howItWorks.trustDataTitle));
  // Technical details is a closed disclosure holding the moved step list and model names.
  const details = all.find(node => node.type === 'details');
  assert.ok(details, 'Technical details is a disclosure');
  assert.equal(all.find(node => node.type === 'details').props.open, undefined, 'closed by default');
  assert.equal(text(all.find(node => node.type === 'summary')).trim(), dictionary.howItWorks.technicalTitle + dictionary.howItWorks.technicalSummary);
  for (const key of ['upload', 'outline', 'name', 'source', 'correction', 'leftovers', 'samJob', 'sparkJob', 'voiceJob', 'openJob']) {
    assert.ok(body.includes(dictionary.about[key]), 'Technical details includes about.' + key);
  }
});

for (const locale of ['en', 'ja']) test(`How it works leaves out the false and corrected claims (${locale})`, async () => {
  const body = text(await render(locale, false));
  if (locale === 'en') {
    assert.doesNotMatch(body, /Only your signed-in account can view your meals in the app/);
    assert.doesNotMatch(body, /Unsure/);
    assert.doesNotMatch(body, /USDA FoodData Central when a food matches/);
    assert.doesNotMatch(body, /Your meal is ready/);
    assert.doesNotMatch(body, /doesn’t need an account|doesn't need an account/);
    assert.doesNotMatch(body, /Change a food, an amount or a number/);
    assert.match(body, /If you turn notifications on, a notification names the food/);
    assert.match(body, /The app provides no advice, sets no targets, and makes no health claims\./);
  } else {
    assert.doesNotMatch(body, /サインインしたあなたのアカウントだけです/);
    assert.doesNotMatch(body, /一致する食品があれば USDA FoodData Central の値を、なければモデルの推定値を使います/);
    assert.doesNotMatch(body, /食事の準備ができました/);
    assert.match(body, /通知をオンにすると、食品名とカロリー、たんぱく質をお知らせします/);
    assert.match(body, /このアプリは、アドバイスや目標の設定、健康に関する主張を行いません。/);
    assert.match(body, /記録ができたら、食品と量を確認してください。/);
  }
  for (const key of ['dataDescription', 'dataTitle', 'mealsTitle', 'empty', 'photoLink', 'back']) {
    assert.equal(key in messages[locale].about, false, 'removed about.' + key);
  }
});

for (const locale of ['en', 'ja']) test(`Technical details models match the privacy policy (${locale})`, async () => {
  const content = legalContentFixture();
  const privacy = content.legalDocuments[locale].privacy.sections.map(section => section.title + ' ' + section.paragraphs.join(' ')).join(' ');
  const body = text(await render(locale, false));
  const details = body.slice(body.indexOf(messages[locale].howItWorks.technicalTitle));
  for (const name of ['SAM 3.1', 'Muse Spark 1.3', 'Muse Voice Transcribe 1.0', 'Muse Spark Open']) {
    assert.ok(privacy.includes(name), 'privacy policy names ' + name);
    assert.ok(details.includes(name), 'Technical details names ' + name);
  }
  assert.ok(details.includes('Baseten') && privacy.includes('Baseten'));
});

for (const locale of ['en', 'ja']) test(`the notice appears only after returning signed in (${locale})`, async () => {
  const notice = messages[locale].howItWorks.notice;
  const returned = await render(locale, true, {notice: '1'});
  assert.ok(nodes(returned).some(node => node.props?.role === 'status' && text(node) === notice));
  const fresh = await render(locale, true, {});
  assert.ok(!text(fresh).includes(notice));
  const signedOut = await render(locale, false, {notice: '1'});
  assert.ok(!text(signedOut).includes(notice));
});
