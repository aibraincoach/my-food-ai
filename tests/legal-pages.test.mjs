import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync,readdirSync} from 'node:fs';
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

// Publication copy follows the committed schema default, including a later
// #1583/#1589 SET DEFAULT; this does not assert any migration is live/applied.
test('bilingual new-account audience copy matches the actual migration-source default', async () => {
  const directory=new URL('../supabase/migrations/',import.meta.url);
  let defaultAudience;
  for(const file of readdirSync(directory).filter(name=>name.endsWith('.sql')).sort()) {
    const sql=readFileSync(new URL(file,directory),'utf8').replace(/--[^\n]*/g,'');
    for(const statement of sql.split(';')) {
      if(!/\balter\s+table\s+(?:if\s+exists\s+)?(?:only\s+)?public\.profiles\b/i.test(statement))continue;
      const changes=statement.matchAll(/(?:add\s+column\s+default_visibility\s+text\s+not\s+null\s+default|alter\s+column\s+default_visibility\s+set\s+default)\s*'([^']+)'|alter\s+column\s+default_visibility\s+drop\s+default/gi);
      for(const change of changes)defaultAudience=change[1];
    }
  }
  assert.ok(['only_me','everyone'].includes(defaultAudience),'Publication review must reconcile any new/absent signup default');
  const sentences={only_me:{en:'New accounts post to Only me by default.',ja:'新しいアカウントでは、食事の公開範囲の初期設定は「自分のみ」です。'},everyone:{en:'New accounts post to Everyone by default.',ja:'新しいアカウントでは、食事の公開範囲の初期設定は「全員」です。'}};
  for(const lang of ['en','ja']) {
    const fixture=documentFixture(lang),Page=fixture.load('src/app/privacy/page.tsx').default;
    const rendered=text(await expand(Page({searchParams:Promise.resolve({lang})})));
    assert.ok(rendered.includes(sentences[defaultAudience][lang]),`Update ${lang} policy copy in the same #1583/#1589 default-audience release`);
    const other=defaultAudience==='only_me'?'everyone':'only_me';
    assert.ok(!rendered.includes(sentences[other][lang]),'Do not retain a contradictory default sentence');
  }
});
