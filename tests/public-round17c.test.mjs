import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import ts from 'typescript';
import {readFileSync} from 'node:fs';
const jsx=(type,props)=>({type,props});
const code=ts.transpileModule(readFileSync(new URL('../src/components/social/PublicFeed.tsx',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText;
function render(locale){
 const exports={},deps={'react':{useRef:v=>({current:v}),useState:v=>[v,()=>{}],useEffect:()=>{},useCallback:f=>f},'next/link':{default:'a'},'react/jsx-runtime':{jsx,jsxs:jsx},'next-intl':{useLocale:()=>locale,useTimeZone:()=>'UTC',useTranslations:()=>key=>key},'@/i18n/format':{formatDate:()=> '12:34'}};
 vm.runInNewContext(code,{exports,Date,require:name=>{assert.ok(deps[name],name);return deps[name];}});
 return exports.default({initial:{cards:[{id:'public-meal',handle:'reader',eaten_at:'2026-12-09T12:34:00Z',visibility:'everyone',caption:'UNDRAWN CAPTION',items:[{name:'UNDRAWN NUTRITION',calories:987}],photos:[{url:'/p/public/photo/1080',width:1080,height:720}]}],next:'cursor'}});
}
function nodes(n){return !n||typeof n!=='object'?[]:Array.isArray(n)?n.flatMap(nodes):[n,...nodes(n.props?.children)];}
for(const locale of ['en','ja'])test(`17c ${locale}: square edge-to-edge photo with person/time only and no More control`,()=>{
 const tree=render(locale),all=nodes(tree),photo=all.find(n=>n.type==='img'),card=all.find(n=>n.type==='article');
 assert.match(card.props.className,/aspect-square w-full/);assert.equal(photo.props.src,'/p/public/photo/1080');assert.equal(photo.props.className,'size-full object-cover');
 assert.equal(all.find(n=>n.props?.['data-i18n-stored']==='handle').props.children,'reader');assert.equal(all.find(n=>n.type==='time').props.dateTime,'2026-12-09T12:34:00Z');
 assert.equal(all.find(n=>n.type==='a').props.href,'/social/public-meal');assert.equal(all.some(n=>n.type==='button'),false);
 assert.doesNotMatch(JSON.stringify(tree),/UNDRAWN|987|more|audience|reaction|Example/);
});
