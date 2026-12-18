// #1827 Part B: the privacy and terms pages carry the Meds & vitamins
// statements in English and Japanese and show the changed update date.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import ts from 'typescript';

const SENTENCES = {
  privacyInfo: {
    en: 'If you record a medicine, vitamin or other supplement under Meds & vitamins, the app stores the name, amount, unit and time you enter. These entries are not sent for meal analysis, have no audience setting and are never shown to other people in the app, in a share link or through the API. They are deleted when your account is deleted.',
    ja: '「薬・サプリ」で薬、ビタミン、その他のサプリメントを記録すると、入力した名前、量、単位、時間を保存します。これらの記録は食事の分析には送信されず、公開範囲の設定はなく、アプリ内、共有リンク、APIのいずれでも他の人に表示されません。アカウントを削除すると、これらの記録も削除されます。',
  },
  privacyDelete: {
    en: 'To delete a Meds & vitamins entry, open it and choose Delete entry. It is deleted at once and is not kept in Recently deleted.',
    ja: '「薬・サプリ」の記録を削除するには、記録を開いて「記録を削除」を選びます。記録はすぐに削除され、「最近削除した投稿」には保存されません。',
  },
  terms: {
    en: 'Meds & vitamins entries record only what you type. The app does not check a name, dose or time, does not remind you and does not warn about interactions.',
    ja: '「薬・サプリ」の記録は、入力された内容をそのまま保存するものです。本アプリは名前、用量、時間を確認せず、通知や飲み合わせの警告も行いません。',
  },
  updated: {en: 'Last updated: 17 December 2026', ja: '最終更新：2026年12月17日'},
};

function documentFixture(locale) {
  const jsx = (type, props) => ({type, props: props ?? {}});
  const dependencies = {
    'react/jsx-runtime': {jsx, jsxs: jsx}, react: {Suspense: 'suspense'},
    'next/link': {default: 'a'},
    'next-intl/server': {getLocale: async () => locale},
    '@/lib/brand': {APP_NAME: 'Synthetic Food App'},
  };
  const load = rel => {
    const exports = {};
    const source = readFileSync(new URL('../' + rel, import.meta.url), 'utf8');
    const code = ts.transpileModule(source, {compilerOptions: {module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022}}).outputText;
    vm.runInNewContext(code, {exports, require(name) {assert.ok(name in dependencies, 'Unexpected dependency ' + name); return dependencies[name];}});
    return exports;
  };
  for (const l of ['en', 'ja']) dependencies['../../../messages/' + l + '.json'] = {default: JSON.parse(readFileSync(new URL('../messages/' + l + '.json', import.meta.url), 'utf8'))};
  dependencies['@/lib/legal/content'] = load('src/lib/legal/content.ts');
  dependencies['./content'] = dependencies['@/lib/legal/content'];
  dependencies['@/lib/legal/request'] = load('src/lib/legal/request.ts');
  dependencies['./LegalLinks'] = load('src/components/legal/LegalLinks.tsx');
  dependencies['@/components/legal/LegalDocument'] = load('src/components/legal/LegalDocument.tsx');
  return {load};
}
async function expand(node) {
  if (Array.isArray(node)) return (await Promise.all(node.map(expand))).flat();
  if (node == null || typeof node !== 'object') return node;
  if (typeof node.type === 'function') return expand(await node.type(node.props));
  return {...node, props: {...node.props, children: await expand(node.props.children)}};
}
function nodes(tree) {return Array.isArray(tree) ? tree.flatMap(nodes) : tree && typeof tree === 'object' ? [tree, ...nodes(tree.props.children)] : [];}
function text(tree) {return Array.isArray(tree) ? tree.map(text).join('') : tree && typeof tree === 'object' ? text(tree.props.children) : String(tree ?? '');}

for (const lang of ['en', 'ja']) {
  test(`privacy ${lang} carries the Meds & vitamins sentences, names medicines and supplements, and shows the update date`, async () => {
    const fixture = documentFixture(lang);
    const Page = fixture.load('src/app/privacy/page.tsx').default;
    const rendered = text(await expand(Page({searchParams: Promise.resolve({lang})})));
    assert.ok(rendered.includes(SENTENCES.privacyInfo[lang]));
    assert.ok(rendered.includes(SENTENCES.privacyDelete[lang]));
    assert.ok(rendered.includes(SENTENCES.updated[lang]));
    if (lang === 'en') {
      assert.match(rendered, /medicine/i);
      assert.match(rendered, /supplement/i);
      assert.match(rendered, /Meds & vitamins/);
    } else {
      assert.match(rendered, /薬/);
      assert.match(rendered, /サプリメント/);
      assert.match(rendered, /最近削除した投稿/);
      assert.match(rendered, /薬・サプリ/);
    }
  });
  test(`terms ${lang} carries the Meds & vitamins sentence, names medicines and supplements, and shows the update date`, async () => {
    const fixture = documentFixture(lang);
    const Page = fixture.load('src/app/terms/page.tsx').default;
    const rendered = text(await expand(Page({searchParams: Promise.resolve({lang})})));
    assert.ok(rendered.includes(SENTENCES.terms[lang]));
    assert.ok(rendered.includes(SENTENCES.updated[lang]));
    if (lang === 'en') {
      assert.match(rendered, /Meds & vitamins/);
      assert.match(rendered, /dose/i);
      assert.match(rendered, /interactions/i);
    } else {
      assert.match(rendered, /薬・サプリ/);
      assert.match(rendered, /用量/);
      assert.match(rendered, /飲み合わせ/);
    }
  });
}
