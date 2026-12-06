import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import {createTranslator} from 'next-intl';
import * as format from '../src/i18n/format.ts';
const code=ts.transpileModule(readFileSync(new URL('../src/components/DayHeader.tsx',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX}}).outputText;
function text(node){if(node==null||node===false)return '';if(Array.isArray(node))return node.map(text).join(' ');return typeof node==='object'?text(node.props?.children):String(node);}
for(const locale of ['en','ja'])test(`${locale}: pending day has no calorie estimate; ready day exposes its measured total`,()=>{
 const messages=JSON.parse(readFileSync(new URL(`../messages/${locale}.json`,import.meta.url),'utf8'));
 const exports={},jsx=(type,props)=>({type,props});
 vm.runInNewContext(code,{exports,Date,Intl,require(name){
  if(name==='react/jsx-runtime')return{jsx,jsxs:jsx,Fragment:'fragment'};
  if(name==='react')return{useRef:current=>({current}),useState:current=>[current,()=>{}],useEffect:()=>{}};
  if(name==='next-intl')return{useLocale:()=>locale,useTranslations:namespace=>createTranslator({locale,messages,namespace,onError:error=>{throw error;}})};
  if(name==='@/i18n/format')return format;
  if(name==='@/lib/posts/days')return{dateInZone:()=> '2026-12-06',shiftDay:()=> '2026-12-05'};
  if(name==='@/lib/theme/tokens')return{tokens:{border:{hairline:1},spacing:{'top-h':56}}};
  throw Error(name);
 }});
 const render=(ready,kcal)=>text(exports.default({day:'2026-12-06',zone:'UTC',empty:false,total:{day:'2026-12-06',ready,kcal}}));
 assert.doesNotMatch(render(false,0),/kcal/);
 assert.match(render(true,430),/430.*kcal/);
 assert.match(render(true,0),/0.*kcal/,'an actual ready zero remains valid');
});
