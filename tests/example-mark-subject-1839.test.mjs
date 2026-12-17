import assert from 'node:assert/strict';
import test from 'node:test';
import {createRequire} from 'node:module';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import en from '../messages/en.json' with {type:'json'};
import ja from '../messages/ja.json' with {type:'json'};
import {socialCardPost} from '../src/lib/social/card.ts';

// #1839: the Example mark takes what it marks. Meals speak "Example meal";
// accounts speak "Example account" (JA: 例の食事 / 例のアカウント). The visible word is unchanged.
const require=createRequire(import.meta.url);
const {NextIntlClientProvider}=require('next-intl');
const {AppRouterContext}=require('next/dist/shared/lib/app-router-context.shared-runtime.js');
const PostCard=require('../src/components/PostCard.tsx').default;
const PublicMealPreview=require('../src/components/social/PublicMealPreview.tsx').default;
const PersonProfile=require('../src/components/social/PersonProfile.tsx').default;
const router={push(){},replace(){},prefetch(){},refresh(){},back(){},forward(){}};
const messages={en,ja};
const render=(component,props,locale)=>renderToStaticMarkup(React.createElement(AppRouterContext.Provider,{value:router},React.createElement(NextIntlClientProvider,{locale,timeZone:'UTC',messages:messages[locale]},React.createElement(component,props))));
const id='14660000-0000-4000-8000-000000000010';
const item={id:'14660000-0000-4000-8000-000000000012',name:'Rice',portion_text:'100 g',portion_grams:100,count_text:null,not_eaten_grams:null,not_eaten_calories:null,not_eaten_count_text:null,calories:130,protein_g:2,carbs_g:28,fat_g:0.3,fibre_g:0.5,sugar_g:0,sodium_mg:0,micronutrients:[]};
const card={id,handle:'son_fixture',avatar_url:null,eaten_at:'2026-11-22T08:00:00Z',caption:'Lunch',visibility:'everyone',photos:[{url:'/p/14660000-0000-4000-8000-000000000011_'+'a'.repeat(32)+'_1080.webp',width:800,height:800}],items:[item],example:true};
const person={display_name:null,handle:'sora.eats',avatar_url:null,followers:0,following:0,meals:3,follow_state:null,example:true};
// What ExampleMark puts in the markup: the drawn word hidden from screen readers, then the spoken label.
const mark=(locale,subject)=>`<span data-example-mark="true" role="note" aria-label="${subject==='account'?messages[locale].social.exampleAccountLabel:messages[locale].social.exampleMarkLabel}" class="inline-flex h-[22px] flex-none items-center rounded-[11px] bg-card px-[9px] font-semibold text-text ring-1 ring-inset ring-line ${subject==='account'?'text-[13px]':'text-[12px]'}"><span aria-hidden="true">${messages[locale].social.exampleMark}</span></span>`;
for(const locale of ['en','ja']){
 test(`${locale}: a meal card and the public meal preview speak "Example meal"`,()=>{
  const cardHtml=render(PostCard,{post:socialCardPost(card)},locale);
  assert.ok(cardHtml.includes(mark(locale,'meal')),'meal card mark markup');
  assert.ok(!cardHtml.includes(messages[locale].social.exampleAccountLabel),'meal card never says account');
  const previewHtml=render(PublicMealPreview,{card},locale);
  assert.ok(previewHtml.includes(mark(locale,'meal')),'public meal preview mark markup');
  assert.ok(!previewHtml.includes(messages[locale].social.exampleAccountLabel),'preview never says account');
 });
 test(`${locale}: an example account's profile and people search speak "Example account"`,async()=>{
  const profileHtml=render(PersonProfile,{person,signedIn:true,cards:[],next:null},locale);
  assert.ok(profileHtml.includes(mark(locale,'account')),'profile mark markup');
  assert.ok(!profileHtml.includes(messages[locale].social.exampleMarkLabel),'profile never says meal');
  // PeopleSearch fills its list from a fetch, so it is driven through a small render harness with the real ExampleMark.
  const jsx=(type,props)=>({type,props});
  const microtasks=[],states=[],refs=[],effects=[];let si=0,ri=0,first=true,mounted=false;
  const load=(path,deps,globals={})=>{const exports={};vm.runInNewContext(ts.transpileModule(readFileSync(new URL('../'+path,import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText,{exports,AbortController,queueMicrotask:fn=>microtasks.push(fn),...globals,require:name=>{assert.ok(name in deps,'Unexpected dependency '+name);return deps[name];}});return exports.default;};
  const intl={useTranslations:ns=>(key,values={})=>{let text=key.split('.').reduce((v,k)=>v?.[k],messages[locale][ns])??key;for(const[k,v]of Object.entries(values))text=text.replace('{'+k+'}',String(v));return text;}};
  const Mark=load('src/components/social/ExampleMark.tsx',{'react/jsx-runtime':{jsx,jsxs:jsx},'next-intl':intl});
  const deps={'react':{useState:v=>{const i=si++;if(!(i in states))states[i]=typeof v==='function'?v():v;return[states[i],x=>{states[i]=typeof x==='function'?x(states[i]):x;}];},useRef:v=>{const i=ri++;return refs[i]??={current:v};},useEffect:fn=>{if(first)effects.push(fn);},useCallback:f=>f},
   'react/jsx-runtime':{jsx,jsxs:jsx,Fragment:'fragment'},'next-intl':intl,'next/navigation':{useRouter:()=>({})},
   '@/lib/social/display-name':{displayNameKey:()=>null},'@/lib/social/follow-name':{followNameKey:k=>'follow.'+(k||'request')},'@/lib/social/visibility':{socialSearchQuery:q=>q},
   'next/link':{default:'a'},'@/components/Avatar':{default:'Avatar'},'./SearchTabs':{default:'SearchTabs'},'./ExampleMark':{default:Mark},'@/components/ui/Button':{Button:'button'},'@/components/UndoToast':{default:'p'},'@/components/ui/ActionButton':{ActionButton:'button'},'@/components/ui/Icon':{Icon:'icon'}};
  const Search=load('src/components/social/PeopleSearch.tsx',deps,{fetch:async()=>({ok:true,json:async()=>({people:[{handle:'sora.eats',display_name:null,avatar_url:null,example:true}]})})});
  const draw=()=>{si=0;ri=0;const tree=Search({initialQuery:'sora',ownHandle:'owner',connections:[]});first=false;return tree;};
  let tree=draw();
  if(!mounted){mounted=true;for(const effect of effects)effect();}
  const find=(n,type)=>Array.isArray(n)?n.map(c=>find(c,type)).find(Boolean):n?.props?(n.type===type?n:find(n.props.children,type)):null;
  for(let i=0;i<6;i++){for(const t of microtasks.splice(0))t();await new Promise(r=>setImmediate(r));tree=draw();}
  const marks=[];const walk=n=>{if(Array.isArray(n))n.forEach(walk);else if(n?.props){if(n.type===Mark)marks.push(n);walk(n.props.children);}};walk(tree);
  assert.equal(marks.length,1,'one mark in people search');
  const el=Mark(marks[0].props);
  assert.equal(el.props.role,'note');assert.equal(el.props['aria-label'],messages[locale].social.exampleAccountLabel);
  assert.equal((Array.isArray(el.props.children)?el.props.children[0]:el.props.children).props.children,messages[locale].social.exampleMark);
 });
}
