import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import ts from 'typescript';
import {NextRequest} from 'next/server.js';
import {middleware, config} from '../src/middleware.ts';

// Auth and account provisioning failures must not prevent reading the policies.
test('legal document middleware stays public and sets a validated locale without Auth', async () => {
  const prior = globalThis.fetch;
  let requests = 0;
  globalThis.fetch = async () => {requests++; throw Error('Policies must not call Auth');};
  try {
    for (const path of ['/privacy', '/terms']) {
      assert.ok(config.matcher.includes(path));
      for (const lang of ['en', 'ja']) {
        const response = await middleware(new NextRequest(`https://app.invalid${path}?lang=${lang}`));
        assert.equal(response.status, 200);
        assert.equal(response.headers.get('location'), null);
        assert.equal(response.headers.get('x-middleware-request-x-mfa-shell-locale'), lang);
      }
      const invalid = await middleware(new NextRequest(`https://app.invalid${path}?lang=bogus`, {headers: {'x-mfa-shell-locale': 'ja'}}));
      assert.equal(invalid.headers.get('x-middleware-request-x-mfa-shell-locale'), null);
    }
    assert.equal(requests, 0);
  } finally {globalThis.fetch = prior;}
});

function documentFixture(locale) {
  const jsx = (type, props) => ({type, props: props ?? {}});
  const dependencies = {
    'react/jsx-runtime': {jsx, jsxs: jsx}, react: {Suspense: 'suspense'},
    'next/link': {default: 'a'},
    'next-intl/server': {getLocale: async () => locale},
    '@/lib/brand': {APP_NAME: 'Synthetic Food App'},
  };
  const load = path => {
    const exports = {};
    const source = readFileSync(new URL('../' + path, import.meta.url), 'utf8');
    const code = ts.transpileModule(source, {compilerOptions: {module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022}}).outputText;
    vm.runInNewContext(code, {exports, require(name) {assert.ok(name in dependencies, 'Unexpected dependency ' + name); return dependencies[name];}});
    return exports;
  };
  dependencies['@/lib/legal/content'] = load('src/lib/legal/content.ts');
  dependencies['./LegalLinks'] = load('src/components/legal/LegalLinks.tsx');
  dependencies['@/components/legal/LegalDocument'] = load('src/components/legal/LegalDocument.tsx');
  return {load, links: dependencies['./LegalLinks']};
}
async function expand(node) {
  if (Array.isArray(node)) return (await Promise.all(node.map(expand))).flat();
  if (node == null || typeof node !== 'object') return node;
  if (typeof node.type === 'function') return expand(await node.type(node.props));
  return {...node, props: {...node.props, children: await expand(node.props.children)}};
}
function nodes(tree) {return Array.isArray(tree) ? tree.flatMap(nodes) : tree && typeof tree === 'object' ? [tree, ...nodes(tree.props.children)] : [];}
function text(tree) {return Array.isArray(tree) ? tree.map(text).join('') : tree && typeof tree === 'object' ? text(tree.props.children) : String(tree ?? '');}
for (const lang of ['en', 'ja']) for (const kind of ['privacy', 'terms']) test(`${kind} renders ${lang} signed out with language and policy navigation`, async () => {
  const fixture = documentFixture('en');
  const Page = fixture.load(`src/app/${kind}/page.tsx`).default;
  const tree = await expand(Page({searchParams: Promise.resolve({lang})}));
  const all = nodes(tree);
  assert.equal(all.find(node => node.type === 'main').props.lang, lang);
  assert.ok(all.some(node => node.type === 'h1' && text(node).includes(lang === 'ja' ? kind === 'privacy' ? 'プライバシーポリシー' : '利用規約' : kind === 'privacy' ? 'Privacy policy' : 'Terms of use')));
  const hrefs = all.filter(node => node.type === 'a').map(node => node.props.href);
  for (const href of [`/${kind}?lang=en`, `/${kind}?lang=ja`, `/privacy?lang=${lang}`, `/terms?lang=${lang}`]) assert.ok(hrefs.includes(href), href);
});
test('Japanese signup agreement names both documents with working app links', async () => {
  const fixture = documentFixture('ja');
  const tree = await expand(await fixture.links.JoiningAgreement());
  assert.match(text(tree), /登録することで/);
  assert.deepEqual(nodes(tree).filter(node => node.type === 'a').map(node => node.props.href), ['/terms?lang=ja', '/privacy?lang=ja']);
});

// Regression for privacy copy: audience narrowing rotates photo capabilities,
// while the separate explicit link remains active (0102 rotate_narrowed_meal_photos).
for (const lang of ['en', 'ja']) test(`privacy ${lang} distinguishes audience narrowing from permanent link deletion`, async () => {
  const fixture = documentFixture(lang);
  const Page = fixture.load('src/app/privacy/page.tsx').default;
  const rendered = text(await expand(Page({searchParams: Promise.resolve({lang})})));
  if (lang === 'en') {
    assert.match(rendered, /Making a meal’s audience more private does not turn off an active share link/);
    assert.match(rendered, /turn it off or replace it with a new link in the meal’s sharing controls/);
    assert.match(rendered, /Deleting the meal ends that link permanently; restoring the meal does not restore the link/);
    assert.doesNotMatch(rendered, /Making the meal more private or deleting it revokes its link/);
  } else {
    assert.match(rendered, /食事の公開範囲を狭めても、有効な共有リンクは無効になりません/);
    assert.match(rendered, /食事の共有設定でリンクをオフにするか、新しいリンクに置き換えてください/);
    assert.match(rendered, /食事を削除すると、そのリンクは永久に無効になります。食事を復元しても、リンクは復元されません/);
    assert.doesNotMatch(rendered, /公開範囲を狭めたり、食事を削除したりするとリンクは無効/);
  }
});
