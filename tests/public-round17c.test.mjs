import {sharedNumbersModules} from './fixtures/shared-numbers-modules.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import ts from 'typescript';
import {readFileSync} from 'node:fs';
import {formatDate} from '../src/i18n/format.ts';
import * as totals from '../src/lib/nutrition/totals.ts';
import * as localFormats from '../src/lib/time/local.ts';
const jsx=(type,props)=>typeof type==='function'?type(props):({type,props});
const code=ts.transpileModule(readFileSync(new URL('../src/components/social/PublicFeed.tsx',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText;
function render(locale,{deviceZone='UTC',server=false,example=false}={}){
 const exports={},deps={...sharedNumbersModules,'react':{useRef:v=>({current:v}),useState:v=>[v,()=>{}],useEffect:()=>{},useCallback:f=>f,useSyncExternalStore:(_subscribe,snapshot,serverSnapshot)=>server?serverSnapshot():snapshot()},'next/link':{default:'a'},'react/jsx-runtime':{jsx,jsxs:jsx},'next-intl':{useLocale:()=>locale,useTimeZone:()=>'UTC',useTranslations:()=>key=>key},'@/i18n/format':{formatDate},'@/lib/time/local':localFormats,'@/components/Avatar':{default:'avatar'},'./ExampleMark':{default:'ExampleMark'},'@/components/Carousel':{default:'carousel'},'@/lib/nutrition/totals':totals};
 const timeExports={};vm.runInNewContext(ts.transpileModule(readFileSync(new URL('../src/components/LocalTime.tsx',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText,{exports:timeExports,Intl:{DateTimeFormat:()=>({resolvedOptions:()=>({timeZone:deviceZone})})},require:name=>{assert.ok(deps[name],name);return deps[name];}});deps['@/components/LocalTime']=timeExports;const preview={};vm.runInNewContext(ts.transpileModule(readFileSync(new URL('../src/components/social/PublicMealPreview.tsx',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText,{exports:preview,Date,require:name=>{assert.ok(deps[name],name);return deps[name];}});deps['./PublicMealPreview']=preview;
 vm.runInNewContext(code,{exports,Date,require:name=>{assert.ok(deps[name],name);return deps[name];}});
 return exports.default({initial:{cards:[{id:'public-meal',example,handle:'reader',eaten_at:'2026-12-09T12:34:00Z',visibility:'everyone',caption:'UNDRAWN CAPTION',items:[{name:'UNDRAWN NUTRITION',calories:987}],photos:[{url:'/p/public/photo/1080',width:1080,height:720}]}],next:'cursor'}});
}
function nodes(n){return !n||typeof n!=='object'?[]:Array.isArray(n)?n.flatMap(nodes):[n,...nodes(n.props?.children)];}
for(const locale of ['en','ja'])test(`17c ${locale}: square edge-to-edge photo with person/time and actual nutrition without More or reactions`,()=>{
 const tree=render(locale),all=nodes(tree),photo=all.find(n=>n.type==='img'),card=all.find(n=>n.type==='article');
 assert.match(card.props.className,/w-full/);assert.ok(all.some(n=>n.type==='div'&&n.props?.className?.includes('aspect-square w-full')));assert.equal(photo.props.src,'/p/public/photo/1080');assert.equal(photo.props.className,'size-full object-cover');
 assert.equal(all.find(n=>n.props?.['data-i18n-stored']==='handle').props.children,'reader');assert.equal(all.find(n=>n.type==='time').props.dateTime,'2026-12-09T12:34:00Z');
 assert.equal(all.find(n=>n.type==='a').props.href,'/social/public-meal');assert.equal(all.some(n=>n.type==='button'),false);
 assert.match(JSON.stringify(tree),/987/);assert.doesNotMatch(JSON.stringify(tree),/UNDRAWN|more|audience|reaction|exampleMark/);
});

for(const locale of ['en','ja'])test(`first-time ${locale} public meal uses Tokyo device time without a timezone cookie`,()=>{
 const tree=render(locale,{deviceZone:'Asia/Tokyo'}),time=nodes(tree).find(n=>n.type==='time');
 assert.equal(time.props.children,localFormats.formatLocalTime(locale,'2026-12-09T12:34:00Z','Asia/Tokyo'));
 assert.notEqual(time.props.children,localFormats.formatLocalTime(locale,'2026-12-09T12:34:00Z','UTC'));
});
test('server hydration snapshot avoids a misleading UTC time before the device zone is known',()=>{
 const time=nodes(render('en',{deviceZone:'Asia/Tokyo',server:true})).find(n=>n.type==='time');assert.equal(time.props.children,'—');
});

// Round 49 draws one Example mark by the handle; the undrawn photo badge stays out.
for(const locale of['en','ja'])test(locale+' an example meal shows the Round 49 mark by the handle and no photo badge; a real meal shows none',()=>{
 const tree=render(locale,{example:true}),all=nodes(tree);
 assert.ok(all.some(node=>node.type==='img'));
 assert.equal(all.filter(node=>node.type==='ExampleMark').length,1);
 assert.doesNotMatch(JSON.stringify(tree),/bottom-3 left-3/);
 assert.equal(nodes(render(locale,{example:false})).some(node=>node.type==='ExampleMark'),false);
});
