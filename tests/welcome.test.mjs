import * as errorCodes from '../src/lib/auth/error-codes.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import {NextRequest} from 'next/server.js';
import {middleware} from '../src/middleware.ts';
import {readFileSync} from 'node:fs';
import ts from 'typescript';
import vm from 'node:vm';
import * as sharedReturn from '../src/lib/auth/shared-return.ts';
test('signed-out protected user pages land on Welcome; admin keeps404 and shell stays anonymous',async()=>{
 const prior={url:process.env.NEXT_PUBLIC_SUPABASE_URL,key:process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,fetch:globalThis.fetch};
 process.env.NEXT_PUBLIC_SUPABASE_URL='https://fixture.invalid';process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY='fixture-public-key';let calls=0;globalThis.fetch=async()=>{calls++;throw Error('anonymous requests need no database read');};
 try{for(const path of ['/search','/days/2026-11-22','/profile','/posts/example','/notifications','/notifications/requests','/people/mom/followers','/choose-handle']){const r=await middleware(new NextRequest('https://app.invalid'+path));assert.equal(r.status,307);assert.equal(new URL(r.headers.get('location')).pathname,'/welcome',path);}const front=await middleware(new NextRequest('https://app.invalid/?lang=ja'));assert.equal(front.status,200);assert.equal(new URL(front.headers.get('x-middleware-rewrite')).pathname,'/welcome');assert.equal(front.headers.get('Cache-Control'),'private, no-store');assert.equal(front.cookies.get('lang').value,'ja');assert.equal((await middleware(new NextRequest('https://app.invalid/admin'))).status,404);assert.equal(calls,0);const {config}=await import('../src/middleware.ts');assert.ok(config.matcher.includes('/shell'));assert.ok(config.matcher.includes('/welcome'));const shell=await middleware(new NextRequest('https://app.invalid/shell?lang=ja'));assert.equal(shell.status,200);assert.equal(shell.headers.get('x-middleware-request-x-mfa-shell-locale'),'ja');assert.equal(calls,0,'anonymous shell makes no Auth or account request');}
 finally{globalThis.fetch=prior.fetch;for(const [key,value]of [['NEXT_PUBLIC_SUPABASE_URL',prior.url],['NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY',prior.key]])if(value===undefined)delete process.env[key];else process.env[key]=value;}
});
test('Welcome renders the public feed while the working email form has its own sign-in route',()=>{
 const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
 const page=read('src/app/(auth)/welcome/page.tsx'),signin=read('src/app/(auth)/sign-in/page.tsx'),front=read('src/components/social/PublicFrontPage.tsx');
 assert.match(page,/<PublicFrontPage/);assert.doesNotMatch(page,/EmailSignInForm|AuthShell|AuthProduct/);
 assert.match(signin,/<EmailSignInForm/);assert.match(signin,/<AuthShell emailFirst>/);
 assert.match(front,/PublicFeed/);assert.match(front,/\/sign-in\?lang=/);assert.doesNotMatch(front,/AuthProduct|ResultsCard/);
});

test('Round 35 provides the drawn explanations and footer copy in both languages',()=>{
 const english={
  headline:'Record what you eat using a photo, words, or your voice.',
  description:'Review your nutrition without targets or judgment.',
  createAccount:'Create account',whatItDoes:'What it does',howItWorks:'How it works',
  photo:'Photo',words:'Words',voice:'Voice',assistant:'Connect an AI assistant',
  privacy:'Privacy Policy',terms:'Terms of Service',agentReference:'Agent setup and reference',
  api:'API',mcp:'MCP',example:'Example',hourAge:'{hours} h',
 };
 const japanese={
  headline:'食べたものを、写真、文章、または音声で記録できます。',
  description:'目標や評価なしで、栄養を確認できます。',
  createAccount:'アカウントを作成',whatItDoes:'できること',howItWorks:'しくみ',
  photo:'写真',words:'文章',voice:'音声',assistant:'AIアシスタントを接続',
  privacy:'プライバシーポリシー',terms:'利用規約',agentReference:'エージェントの設定とリファレンス',
  api:'API',mcp:'MCP',example:'例',hourAge:'{hours}時間前',
 };
 for(const [locale,expected] of [['en',english],['ja',japanese]]){
  const messages=JSON.parse(readFileSync(new URL(`../messages/${locale}.json`,import.meta.url),'utf8'));
  assert.deepEqual(messages.publicFront,expected);
 }
});

test('the signed-out hero uses the same signup and public feed in English and Japanese',async()=>{
 const file=new URL('../src/components/social/PublicFrontPage.tsx',import.meta.url);
 const code=ts.transpileModule(readFileSync(file,'utf8'),{
  compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX},
 }).outputText;
 const jsx=(type,props)=>({type,props});
 const nodes=value=>Array.isArray(value)?value.flatMap(nodes):value?.props?[value,...nodes(value.props.children)]:[];
 for(const locale of ['en','ja']){
  const dictionary=JSON.parse(readFileSync(new URL(`../messages/${locale}.json`,import.meta.url),'utf8'));
  const exports={},page={cards:[],next:null},reader={};
  const deps={
   'react/jsx-runtime':{jsx,jsxs:jsx},'next/server':{connection:async()=>{}},'next/link':{default:'link'},
   'next-intl/server':{getLocale:async()=>locale,getTranslations:async namespace=>key=>{
    assert.equal(typeof dictionary[namespace][key],'string',namespace+'.'+key);
    return dictionary[namespace][key];
   }},
   '@/lib/auth/error-codes':errorCodes,'@/lib/auth/shared-return':sharedReturn,'@/lib/supabase/server':{createClient:async()=>reader},
   '@/lib/cancellation':{abortSignals:{timeout:()=>new AbortController().signal}},
   '@/lib/social/public-feed':{readSharedFirstPage:async(db,locale)=>{assert.equal(db,reader);return page;},readPublicFeed:async db=>{assert.equal(db,reader);return page;}},
   '@/lib/social/meal-statistics':{mealStatisticsViewer:async()=>null,recordServedMeals:()=>{}},
   '@/components/i18n/CaptureMessages':{default:'capture-messages'},
   '@/components/BrandMark':{BrandMark:'brand'},'@/lib/brand':{APP_NAME:'No Excuses Food App'},'@/lib/legal/content':{legalLocale:v=>v==='ja'?'ja':'en',legalLabels:{en:{howItWorks:'How it works',about:'About us',contactPage:'Contact',privacy:'Privacy Policy',terms:'Terms of Service',apiAndAgents:'API and agents'},ja:{howItWorks:'しくみ',about:'私たちについて',contactPage:'お問い合わせ',privacy:'プライバシーポリシー',terms:'利用規約',apiAndAgents:'API とエージェント'}}},
   '@/components/ui/Icon':{Icon:'icon'},'./PublicFeed':{default:'public-feed'},
  };
  vm.runInNewContext(code,{exports,require:name=>{assert.ok(deps[name],name);return deps[name];}});
  const tree=nodes(await exports.default({returnTo:'/m/23456789'}));
  const links=tree.filter(node=>node.type==='link');
  const join=links.find(link=>link.props.children===dictionary.publicFront.createAccount);
  assert.equal(join.props.href,`/sign-up?lang=${locale}&returnTo=%2Fm%2F23456789`);
  const howLink=links.find(link=>link.props.href===`/how-it-works?lang=${locale}&returnTo=%2Fm%2F23456789`);
  assert.ok(howLink,'How it works link under the main buttons');
  assert.equal(howLink.props.children[0].props.children,dictionary.publicFront.howItWorks);
  assert.deepEqual(links.slice(-6).map(link=>link.props.href),[
   `/how-it-works?lang=${locale}&returnTo=%2Fm%2F23456789`,`/about?lang=${locale}`,`/contact?lang=${locale}`,
   `/privacy?lang=${locale}`,`/terms?lang=${locale}`,'/api',
  ]);
  assert.equal(tree.find(node=>node.type==='public-feed').props.initial,page);
  assert.equal(tree.find(node=>node.type==='section'&&node.props['aria-label']===dictionary.publicFront.example)?.props.children.props.initial,page);
  assert.equal(tree.find(node=>node.type==='h1').props.children,dictionary.publicFront.headline);
 }
 const about=await middleware(new NextRequest('https://app.invalid/how-it-works?lang=ja'));
 assert.equal(about.status,200);
 assert.equal(about.headers.get('x-middleware-request-x-mfa-shell-locale'),'ja');
});
test('Japanese public-page choice persists through Round12 signup on an English browser',async()=>{const first=await middleware(new NextRequest('https://app.invalid/welcome?lang=ja',{headers:{'accept-language':'en'}}));assert.equal(first.cookies.get('lang').value,'ja');const signup=await middleware(new NextRequest('https://app.invalid/sign-up?lang=ja',{headers:{'accept-language':'en',cookie:'lang='+first.cookies.get('lang').value}}));assert.equal(signup.headers.get('x-middleware-request-x-mfa-shell-locale'),'ja');assert.equal(signup.cookies.get('lang').value,'ja');});

test('Sample calories agree with its macros and plausible salmon/rice portions',()=>{const product=new URL('../src/app/(auth)/_components/AuthProduct.tsx',import.meta.url);const s=readFileSync(product,'utf8');const values=Object.fromEntries(['calories','protein','carbs','fat'].map(k=>[k,Number(s.match(new RegExp(k+'={([0-9]+)}'))?.[1])]));assert.ok(Object.values(values).every(Number.isFinite));assert.ok(Math.abs(values.calories-(4*values.protein+4*values.carbs+9*values.fat))<=5,'sample energy must agree within rounding');assert.ok(values.protein>=27,'120g salmon alone supplies about27g protein');assert.match(s,/name: t\('salmon'\), grams: 120/);assert.match(s,/name: t\('rice'\), grams: 150/);});
