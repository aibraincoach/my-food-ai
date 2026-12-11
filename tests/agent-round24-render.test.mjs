// Real component markup with controlled navigation, request actions and device zone.
// This proves rendered semantics/copy; it is not browser geometry or interaction proof.
import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import path from 'node:path';import vm from 'node:vm';import ts from 'typescript';import React from 'react';import{renderToStaticMarkup}from'react-dom/server';import{createTranslator}from'next-intl';import{createRequire}from'node:module';
import * as formats from '../src/i18n/format.ts';import{SITE_URL}from'../src/lib/brand.ts';
const require=createRequire(import.meta.url),root=path.resolve('src');
function render(file,props={},locale='en',kind='read_write'){
 const messages=JSON.parse(fs.readFileSync('messages/'+locale+'.json')),cache=new Map();
 function load(file){if(cache.has(file))return cache.get(file);const exports={};cache.set(file,exports);const code=ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}}).outputText;
 vm.runInNewContext(code,{exports,Date,clearTimeout,setTimeout,require:n=>{
  if(n==='react-dom')return require(n);
  if(n==='react/jsx-runtime')return require(n);
  if(n==='react')return{...React,useState:initial=>React.useState(initial==='read_write'?kind:initial)};
  if(n==='next-intl')return{useLocale:()=>locale,useTranslations:namespace=>createTranslator({locale,messages,namespace})};
  if(n==='next/link')return function FixtureLink({children,...props}){return React.createElement('a',props,children)};
  if(n==='next/navigation')return{useRouter:()=>({replace:()=>assert.fail('SSR cannot navigate'),refresh:()=>assert.fail('SSR cannot refresh')})};
  if(n==='@/lib/brand')return{SITE_URL};
  if(n==='@/i18n/format')return formats;
  if(n==='@/i18n/api-error-text')return{useApiFailureText:()=>()=>assert.fail('SSR cannot issue an action')};
  if(n==='@/lib/ui/use-desktop')return{useDesktop:()=>false};
  if(n==='@/components/LocalTime')return{useDeviceTimeZone:()=>'UTC'};
  if(n==='../actions'||n==='./actions')return{createTokenAction:()=>assert.fail('SSR cannot create'),revokeTokenAction:()=>assert.fail('SSR cannot revoke')};
  if(n.startsWith('@/components/ui/')&&n!=='@/components/ui/Sheet')return require(path.join(root,n.slice(2)+'.tsx'));
  if(n==='@/components/ui/Sheet')return load(path.join(root,'components/ui/Sheet.tsx'));
  if(n.startsWith('@/lib/ui/'))return require(path.join(root,n.slice(2)+'.ts'));
  if(n.startsWith('.'))return load(path.resolve(path.dirname(file),n+'.tsx'));
  throw Error('Unexpected source dependency '+n);
 }});return exports;}
 return renderToStaticMarkup(React.createElement(load(path.join(root,file)).default,props));
}
for(const kind of ['read_write','read_only','link'])test('EN actual connect form selects '+kind+' and describes correct permissions',()=>{const html=render('app/profile/agents/new/NewAgentForm.tsx',{},'en',kind);for(const label of ['Read and write token','Read-only token','Read-only link'])assert.ok(html.includes(label));assert.equal((html.match(/type="radio"/g)||[]).length,3);assert.ok(html.includes('Choose what the agent can do. You can revoke it at any time.'));assert.ok(html.includes(kind==='link'?'Create link':'Create token'));assert.equal(html.includes('<li>Post meals as you</li>'),kind==='read_write');assert.equal(html.includes('Anyone who has the link can read your meals.'),kind==='link');assert.equal(html.includes('target="_blank"'),false,'No extra undrawn guide panel');});
const key='mfa_read_'+'S'.repeat(32),tokenProps={token:key,name:'ChatGPT',mode:'read_only',access_kind:'token',expires_at:null};
for(const locale of ['en','ja'])test(locale+' actual shown-once token uses read-only badge and secret only in readonly value',()=>{const html=render('app/profile/agents/TokenShown.tsx',tokenProps,locale);assert.equal((html.match(new RegExp(key,'g'))||[]).length,1);assert.match(html,/\breadonly(?:="")?/i);assert.ok(html.includes(locale==='en'?'Token created':'トークンを作成しました'));assert.ok(html.includes(locale==='en'?'Read-only token':'読み取り専用トークン'));assert.equal(html.includes('Authorization:'),false);assert.equal(html.includes('href="'+key),false);});
for(const locale of ['en','ja'])test(locale+' actual shown-once link renders private expiry and ChatGPT address',()=>{const html=render('app/profile/agents/TokenShown.tsx',{...tokenProps,access_kind:'link',expires_at:'2027-01-05T00:00:00Z'},locale);assert.ok(html.includes(SITE_URL+'/mcp/k/'+key));assert.ok(html.includes(locale==='en'?'Link created':'リンクを作成しました'));assert.ok(html.includes(locale==='en'?'Keep it private.':'他の人に見せないでください。'));assert.ok(html.includes(locale==='en'?'Jan 5':'1月5日'));assert.equal((html.match(new RegExp(key,'g'))||[]).length,1);if(locale==='en'){const field=html.indexOf('<textarea'),end=html.indexOf('</textarea>')+'</textarea>'.length,instruction=html.indexOf('Paste it into ChatGPT');const buttons=[...html.matchAll(/<button\b[^>]*>[\s\S]*?<\/button>/g)],copy=buttons.find(row=>row[0].includes('Copy link')),done=buttons.find(row=>row[0].includes('>Done<'));assert.ok(html.indexOf('Keep it private.')<field);assert.ok(end<instruction);assert.ok(instruction<copy.index);assert.ok(copy.index+copy[0].length<done.index);}});
test('actual list distinguishes token/nonexpiring and live/expired link without storing a secret',()=>{const base={id:'one',name:'Weekly report',token_last4:'7b10',created_at:'2026-12-03T00:00:00Z',last_used_at:'2026-12-05T00:00:00Z',revoked_at:null,mode:'read_only',access_kind:'token',expires_at:null};const html=render('app/profile/agents/AgentList.tsx',{asOf:'2026-12-10T00:00:00Z',tokens:[base,{...base,id:'two',name:'ChatGPT',access_kind:'link',expires_at:'2027-01-05T00:00:00Z'},{...base,id:'three',name:'Old link',access_kind:'link',expires_at:'2026-12-01T00:00:00Z'}]});for(const text of ['Weekly report','ChatGPT','Old link','Connected Dec 3','Last used Dec 5','Expires Jan 5','Expired Dec 1','link ending 7b10'])assert.ok(html.includes(text),text);assert.ok(!html.includes('mfa_read_'));assert.ok(!html.includes('No activity yet.'));});

for(const kind of ['read_write','read_only','link'])test('JA actual connect form uses read artboard permissions and create label '+kind,()=>{const html=render('app/profile/agents/new/NewAgentForm.tsx',{},'ja',kind);for(const label of ['読み書きトークン','読み取り専用トークン','読み取り専用リンク','食事を投稿し、食事を読み取り、修正を追加します。','食事を読み取ります。投稿や修正はできません。','ChatGPTに貼り付けるリンクです。食事を読み取ります。30日で期限が切れます。'])assert.ok(html.includes(label),label);assert.ok(html.includes('トークンを作成'));assert.equal(html.includes('Read and write token'),false);});
test('JA actual list binds dynamic created date/suffix and expired date to read artboard copy',()=>{const base={id:'one',name:'ChatGPT',token_last4:'9c1d',created_at:'2026-12-06T00:00:00Z',last_used_at:null,revoked_at:null,mode:'read_only',access_kind:'link',expires_at:'2027-01-05T00:00:00Z'};const html=render('app/profile/agents/AgentList.tsx',{asOf:'2026-12-10T00:00:00Z',tokens:[base,{...base,id:'two',name:'Old link',expires_at:'2026-12-01T00:00:00Z'}]},'ja');assert.ok(html.includes('12月6日に作成 · リンク末尾 9c1d'));assert.ok(html.includes('12月1日に期限切れ'));});
