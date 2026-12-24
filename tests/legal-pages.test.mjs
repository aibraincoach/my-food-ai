import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync,readdirSync} from 'node:fs';
import ts from 'typescript';
import {profileAudienceDefault} from './fixtures/legal-default.mjs';
import {NextRequest} from 'next/server.js';
import {middleware, config} from '../src/middleware.ts';

// Auth and account provisioning failures must not prevent reading the policies.
test('legal document middleware stays public and sets a validated locale without Auth', async () => {
  const prior = globalThis.fetch;
  let requests = 0;
  globalThis.fetch = async () => {requests++; throw Error('Policies must not call Auth');};
  try {
    for (const path of ['/privacy', '/terms', '/about', '/contact']) {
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
    const parsed=ts.createSourceFile(path,source,ts.ScriptTarget.Latest,true,path.endsWith('tsx')?ts.ScriptKind.TSX:ts.ScriptKind.TS);
    assert.equal(parsed.parseDiagnostics.length,0,'Actual module must parse: '+path);
    const code = ts.transpileModule(source, {compilerOptions: {module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022}}).outputText;
    vm.runInNewContext(code, {exports, require(name) {assert.ok(name in dependencies, 'Unexpected dependency ' + name); return dependencies[name];}});
    return exports;
  };
  for(const locale of ['en','ja'])dependencies['../../../messages/'+locale+'.json']={default:JSON.parse(readFileSync(new URL('../messages/'+locale+'.json',import.meta.url),'utf8'))};
  dependencies['@/lib/legal/content'] = load('src/lib/legal/content.ts');
  dependencies['./content']=dependencies['@/lib/legal/content'];
  dependencies['@/lib/legal/request']=load('src/lib/legal/request.ts');
  dependencies['./LegalLinks'] = load('src/components/legal/LegalLinks.tsx');
  dependencies['@/components/legal/LegalDocument'] = load('src/components/legal/LegalDocument.tsx');
  dependencies['./InfoDocument'] = load('src/components/legal/InfoDocument.tsx');
  dependencies['@/components/legal/InfoDocument'] = dependencies['./InfoDocument'];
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
  assert.ok(all.some(node => node.type === 'h1' && text(node).includes(lang === 'ja' ? kind === 'privacy' ? 'プライバシーポリシー' : '利用規約' : kind === 'privacy' ? 'Privacy Policy' : 'Terms of Service')));
  assert.ok(all.some(node=>node.type==='nav'&&node.props['aria-label']===(lang==='ja'?'言語':'Language')));
  for(const name of ['English','日本語']) assert.ok(all.some(node=>node.type==='a'&&text(node)===name));
  const home=all.filter(node=>node.type==='a'&&node.props.href==='/');
  assert.equal(home.length,1,'one ordinary home destination');
  assert.equal(home[0].props.prefetch,false,'public policies must not schedule the unrelated home projection');
  assert.ok(text(home[0]).startsWith('Synthetic Food App · '),'visible branded home link retained');
  assert.equal(typeof home[0].props.onClick,'undefined','no replacement click interception');
  const hrefs = all.filter(node => node.type === 'a').map(node => node.props.href);
  assert.ok(hrefs.includes('mailto:privacy@noexcusesfoodapp.tech'),'published contact address');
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
    assert.doesNotMatch(rendered, /\breactions?\b/);
    assert.match(rendered, /Social information includes follows, follow requests, audiences and share-link settings/);
    assert.match(rendered, /your feedback on estimates are also stored/);
    assert.match(rendered, /Making a meal’s audience more private does not turn off an active share link/);
    assert.match(rendered, /turn it off or replace it with a new link in the meal’s sharing controls/);
    assert.match(rendered, /Deleting the meal ends that link permanently; restoring the meal does not restore the link/);
    assert.doesNotMatch(rendered, /Making the meal more private or deleting it revokes its link/);
  } else {
    assert.doesNotMatch(rendered, /リアクション/);
    assert.match(rendered, /フォロー、フォローリクエスト、公開範囲、共有リンクの設定/);
    assert.match(rendered, /保存した食事や推定値への評価も保存されます/);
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
  const defaultAudience=profileAudienceDefault(readdirSync(directory).filter(name=>name.endsWith('.sql')).sort().map(file=>readFileSync(new URL(file,directory),'utf8')));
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

for(const kind of ['privacy','terms']) for(const lang of ['en','ja']) test(`${kind} actual metadata export follows visible ${lang} query, including link previews`,async()=>{
  const fixture=documentFixture(lang==='ja'?'en':'ja'),route=fixture.load(`src/app/${kind}/page.tsx`);
  const metadata=await route.generateMetadata({searchParams:Promise.resolve({lang})});
  const rendered=await expand(route.default({searchParams:Promise.resolve({lang})}));
  assert.equal(metadata.title,text(nodes(rendered).find(node=>node.type==='h1')));
  assert.equal(metadata.description,text(nodes(rendered).find(node=>node.type==='p')));
  assert.equal(metadata.openGraph.title,metadata.title);
  assert.equal(metadata.twitter.title,metadata.title);
  assert.equal(metadata.openGraph.description,metadata.description);
  assert.equal(metadata.twitter.description,metadata.description);
});
for(const [requested,fallback,expected] of [[undefined,'ja','ja'],['invalid','ja','ja'],[['en','ja'],'ja','ja'],[undefined,'fr','en']]) test(`invalid/absent legal query ${JSON.stringify(requested)} uses validated ${fallback} locale`,async()=>{
  const fixture=documentFixture(fallback),route=fixture.load('src/app/privacy/page.tsx');
  const metadata=await route.generateMetadata({searchParams:Promise.resolve({lang:requested})});
  const rendered=await expand(route.default({searchParams:Promise.resolve({lang:requested})}));
  assert.equal(nodes(rendered).find(node=>node.type==='main').props.lang,expected);
  assert.equal(metadata.title,text(nodes(rendered).find(node=>node.type==='h1')));
});
const priorDefault="alter table public.profiles add column default_visibility text not null default 'only_me';";
test('later quoted identifiers and block comments override the earlier audience default',()=>{
 assert.equal(profileAudienceDefault([priorDefault,`/* default 'only_me' */ ALTER /* later */ TABLE "public"."profiles" ALTER COLUMN "default_visibility" SET DEFAULT 'everyone';`]),'everyone');
});
test('commented changes do not alter source default',()=>{
 assert.equal(profileAudienceDefault([priorDefault,`/* ALTER TABLE public.profiles ALTER COLUMN default_visibility SET DEFAULT 'everyone'; */
-- ALTER TABLE public.profiles ALTER COLUMN default_visibility DROP DEFAULT;`]),'only_me');
});
for(const change of ["DROP DEFAULT","SET DEFAULT coalesce('everyone','only_me')","SET DEFAULT 'everyone' || ''","SET DEFAULT 'unsupported'"]) test(`unrecognized later default fails closed: ${change}`,()=>{
 assert.throws(()=>profileAudienceDefault([priorDefault,`ALTER TABLE "public"."profiles" ALTER COLUMN "default_visibility" ${change};`]),/review|expression/);
});
test('dynamic profile DDL requires manual publication review',()=>{
 assert.throws(()=>profileAudienceDefault([priorDefault,"DO $$ BEGIN ALTER TABLE public.profiles ALTER COLUMN default_visibility SET DEFAULT 'everyone'; END $$;"]),/review/);
});

for(const lang of ['en','ja'])test('privacy renders exact message-backed admin visibility/audit notice '+lang,async()=>{const fixture=documentFixture(lang),Page=fixture.load('src/app/privacy/page.tsx').default,tree=await expand(Page({searchParams:Promise.resolve({lang})}));const expected=JSON.parse(readFileSync(new URL('../messages/'+lang+'.json',import.meta.url),'utf8')).privacyAdminVisibility;assert.ok(text(tree).includes(expected));});

for(const lang of['en','ja'])test(`privacy ${lang} starts with plain data answers and current primary-policy links without unconditional training/retention claims`,async()=>{
 const fixture=documentFixture(lang),Page=fixture.load('src/app/privacy/page.tsx').default,tree=await expand(Page({searchParams:Promise.resolve({lang})}));const all=nodes(tree),sections=all.filter(node=>node.type==='section'),top=text(sections[0]),allText=text(tree);
 assert.equal(text(all.find(node=>node.type==='h2')),lang==='en'?'What we do with your data':'データの取り扱いについて');
 for(const value of['Meta','SAM 3.1','Muse Spark 1.3','Muse Voice Transcribe 1.0','Muse Spark Open','Baseten','OpenAI','GPT-5.4 mini','Supabase','30','14','60','privacy@noexcusesfoodapp.tech','Cookie'])assert.ok(top.toLowerCase().includes(value.toLowerCase()),value);
 if(lang==='en'){
  assert.match(top,/don’t sell.*advertisers/);assert.match(top,/third-party advertising or analytics trackers/);assert.match(top,/share-link cookie can associate your account/);assert.match(top,/Training use depends/);assert.match(top,/some services allow content to be used for training/);assert.match(top,/flagged for a possible policy violation/);assert.match(top,/retention rules depend on the product and configuration/);assert.match(top,/no account-deletion button/);assert.match(allText,/cookie lasts up to 30 days/);assert.match(allText,/attribution attached to your account is stored separately/);
 }else{
  for(const term of['販売','広告主','第三者','共有リンク','学習への利用はサービスの条件によって異なり','規約違反の可能性','製品や設定によって異なり','アカウントを削除するボタンはありません','最大30日','Cookieとは別のアカウント情報'])assert.ok(allText.includes(term),term);
 }
 const links=nodes(sections[0]).filter(node=>node.type==='a').map(node=>node.props.href);
 assert.deepEqual(links,['https://dev.meta.ai/legal/terms-of-service','https://dev.meta.ai/legal/commitments','https://www.baseten.co/security-practices/','https://www.baseten.co/dpa/','https://developers.openai.com/api/docs/guides/your-data','https://openai.com/enterprise-privacy/']);
 assert.doesNotMatch(top,/we never use.*train|all requests.*excluded from training|we guarantee zero retention/i);
});
for(const kind of['privacy','terms'])for(const lang of['en','ja'])test(`${kind} ${lang} has no internal storage-migration promise and preserves actual safeguards`,async()=>{const fixture=documentFixture(lang),Page=fixture.load(`src/app/${kind}/page.tsx`).default,rendered=text(await expand(Page({searchParams:Promise.resolve({lang})})));assert.doesNotMatch(rendered,/Cloudflare|\bR2\b|cutover|storage migration|移行を予定|保存経路も使用/);if(kind==='privacy')assert.ok(rendered.includes('Supabase'));else assert.match(rendered,lang==='en'?/does not provide medical advice/:/医療上の助言、診断、治療を提供しません/);});

// #1894: About us and Contact pages, operator details and the four-link group header.
for (const lang of ['en', 'ja']) for (const kind of ['about', 'contact']) test(`${kind} renders ${lang} signed out with language and group links`, async () => {
  const fixture = documentFixture('en');
  const Page = fixture.load(`src/app/${kind}/page.tsx`).default;
  const tree = await expand(Page({searchParams: Promise.resolve({lang})}));
  const all = nodes(tree);
  const labels = fixture.load('src/lib/legal/content.ts').legalLabels[lang];
  assert.equal(all.find(node => node.type === 'main').props.lang, lang);
  assert.ok(all.some(node => node.type === 'h1' && text(node) === (kind === 'about' ? labels.about : labels.contactPage)));
  assert.ok(all.some(node => node.type === 'nav' && node.props['aria-label'] === labels.language));
  for (const name of ['English', '日本語']) assert.ok(all.some(node => node.type === 'a' && text(node) === name));
  const home = all.filter(node => node.type === 'a' && node.props.href === '/');
  assert.equal(home.length, 1, 'one ordinary home destination');
  assert.equal(home[0].props.prefetch, false);
  const hrefs = all.filter(node => node.type === 'a').map(node => node.props.href);
  for (const href of [`/${kind}?lang=en`, `/${kind}?lang=ja`, `/privacy?lang=${lang}`, `/terms?lang=${lang}`, `/about?lang=${lang}`, `/contact?lang=${lang}`]) assert.ok(hrefs.includes(href), href);
  const rendered = text(tree);
  assert.doesNotMatch(rendered, /\[[^\]]*\]/, 'no square-bracket placeholder ships');
});
for (const lang of ['en', 'ja']) test(`about ${lang} names the operator and reuses the app description`, async () => {
  const fixture = documentFixture(lang);
  const content = fixture.load('src/lib/legal/content.ts');
  const Page = fixture.load('src/app/about/page.tsx').default;
  const rendered = text(await expand(Page({searchParams: Promise.resolve({lang})})));
  const messages = JSON.parse(readFileSync(new URL('../messages/' + lang + '.json', import.meta.url), 'utf8'));
  assert.ok(rendered.includes(content.OPERATOR.legalName), 'operator legal name');
  assert.ok(rendered.includes(content.OPERATOR.place), 'operator place');
  assert.ok(rendered.includes(content.legalLabels[lang].whoRuns), 'Who runs this label');
  assert.ok(rendered.includes(messages.about.description.replaceAll('__APP_NAME__', 'Synthetic Food App')), 'app description');
  assert.ok(!rendered.includes('。.'), 'no doubled Japanese full stop');
});
for (const lang of ['en', 'ja']) test(`contact ${lang} shows the existing privacy contact line and address, and no Anything else row`, async () => {
  const fixture = documentFixture(lang);
  const content = fixture.load('src/lib/legal/content.ts');
  const Page = fixture.load('src/app/contact/page.tsx').default;
  const rendered = text(await expand(Page({searchParams: Promise.resolve({lang})})));
  assert.ok(rendered.includes(content.legalLabels[lang].contact), 'privacy contact line');
  assert.ok(rendered.includes(content.LEGAL_CONTACT_EMAIL), 'contact address');
  assert.ok(!rendered.includes('Anything else') && !rendered.includes('その他のお問い合わせ'), 'no support address row');
});
test('operator fields are real values, not empty, bracketed or placeholders', () => {
  const fixture = documentFixture('en');
  const content = fixture.load('src/lib/legal/content.ts');
  assert.deepEqual({...content.OPERATOR}, {legalName: 'AI Insight Collective LLC', place: 'Delaware, United States'});
  for (const [key, value] of Object.entries(content.OPERATOR)) {
    assert.equal(typeof value, 'string', key);
    assert.ok(value.trim().length > 0, key + ' is empty');
    assert.doesNotMatch(value, /[\[\]{}<>]/, key + ' has brackets');
    assert.doesNotMatch(value, /\b(todo|tbd|placeholder|example|xxx|operator name|country)\b/i, key + ' looks like a placeholder');
  }
});
test('one English name for the terms: Terms of Service everywhere, Japanese stays 利用規約', () => {
  const fixture = documentFixture('en');
  const content = fixture.load('src/lib/legal/content.ts');
  assert.equal(content.legalLabels.en.terms, 'Terms of Service');
  assert.equal(content.legalDocuments.en.terms.title, 'Terms of Service');
  assert.equal(content.legalLabels.ja.terms, '利用規約');
  assert.equal(content.legalDocuments.ja.terms.title, '利用規約');
  assert.equal(content.legalLabels.en.privacy, 'Privacy Policy');
  assert.equal(content.legalDocuments.en.privacy.title, 'Privacy Policy');
  const sources = ['src/lib/legal/content.ts', 'src/components/legal/LegalDocument.tsx', 'src/components/legal/LegalLinks.tsx', 'src/components/legal/InfoDocument.tsx', 'messages/en.json'].map(file => readFileSync(new URL('../' + file, import.meta.url), 'utf8'));
  assert.equal(sources.some(source => /Terms of use/.test(source)), false, 'no English Terms of use remains');
});
for (const lang of ['en', 'ja']) for (const [kind, path] of [['privacy', '/privacy'], ['terms', '/terms'], ['about', '/about'], ['contact', '/contact']]) test(`${kind} ${lang} header has the five group links with the current one underlined`, async () => {
  const fixture = documentFixture(lang);
  const content = fixture.load('src/lib/legal/content.ts');
  const Page = fixture.load(`src/app/${kind}/page.tsx`).default;
  const tree = await expand(Page({searchParams: Promise.resolve({lang})}));
  const nav = nodes(tree).find(node => node.type === 'nav' && node.props['data-legal-group-links'] !== undefined);
  assert.ok(nav, 'group links header present');
  const links = nodes(nav).filter(node => node.type === 'a');
  const labels = content.legalLabels[lang];
  assert.deepEqual(links.map(link => text(link)), [labels.howItWorks, labels.privacy, labels.terms, labels.about, labels.contactPage]);
  assert.deepEqual(links.map(link => link.props.href), [`/how-it-works?lang=${lang}`, `/privacy?lang=${lang}`, `/terms?lang=${lang}`, `/about?lang=${lang}`, `/contact?lang=${lang}`]);
  for (const link of links) {
    const current = link.props.href.startsWith(path + '?');
    assert.equal(link.props['aria-current'], current ? 'page' : undefined, path + ' ' + text(link));
    assert.equal(/underline/.test(link.props.className ?? ''), current, 'current link underlined: ' + text(link));
  }
});
for (const lang of ['en', 'ja']) test(`about and contact metadata follow the visible ${lang} query`, async () => {
  const fixture = documentFixture(lang === 'ja' ? 'en' : 'ja');
  for (const kind of ['about', 'contact']) {
    const route = fixture.load(`src/app/${kind}/page.tsx`);
    const metadata = await route.generateMetadata({searchParams: Promise.resolve({lang})});
    const rendered = await expand(route.default({searchParams: Promise.resolve({lang})}));
    assert.equal(metadata.title, text(nodes(rendered).find(node => node.type === 'h1')));
    assert.equal(metadata.openGraph.title, metadata.title);
    assert.equal(metadata.twitter.title, metadata.title);
    assert.ok(metadata.description.length > 0);
    assert.equal(metadata.openGraph.description, metadata.description);
    assert.equal(metadata.twitter.description, metadata.description);
  }
});
for (const lang of ['en', 'ja']) test(`sign-in and profile link to About us and Contact (${lang})`, async () => {
  const fixture = documentFixture(lang);
  const content = fixture.load('src/lib/legal/content.ts');
  const links = await expand(await fixture.links.InfoLinks({}));
  const labels = content.legalLabels[lang];
  assert.deepEqual(nodes(links).filter(node => node.type === 'a').map(node => [text(node), node.props.href]), [[labels.about, `/about?lang=${lang}`], [labels.contactPage, `/contact?lang=${lang}`]]);
  const signIn = readFileSync(new URL('../src/app/(auth)/sign-in/page.tsx', import.meta.url), 'utf8');
  assert.match(signIn, /InfoLinks/);
  const profile = readFileSync(new URL('../src/app/(tabs)/profile/page.tsx', import.meta.url), 'utf8');
  assert.match(profile, /href="\/about"[^>]*>\{t\("aboutUs"\)\}/);
  assert.match(profile, /href="\/contact"[^>]*>\{t\("contact"\)\}/);
  const messages = JSON.parse(readFileSync(new URL('../messages/' + lang + '.json', import.meta.url), 'utf8'));
  assert.equal(messages.profile.aboutUs, labels.about);
  assert.equal(messages.profile.contact, labels.contactPage);
});
