import * as refs from '../src/lib/foods/refs.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {createRequire} from 'node:module';
import {createTranslator} from 'next-intl';
import * as totals from '../src/lib/nutrition/totals.ts';
import * as formats from '../src/i18n/format.ts';
import {dateInZone,shiftDay,validZone} from '../src/lib/posts/days.ts';
import {tokens} from '../src/lib/theme/tokens.ts';
import {daySummaryView} from '../src/lib/posts/day-summary.ts';
const require=createRequire(import.meta.url);
function render(file,locale,day){
 const messages=JSON.parse(fs.readFileSync(new URL('../messages/'+locale+'.json',import.meta.url)));
 const exports={};
 const source=ts.transpileModule(fs.readFileSync(new URL('../src/components/'+file,import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText;
 vm.runInNewContext(source,{exports,Date,Intl,require(name){
  if(name==='react')return {useState:initial=>[typeof initial==='function'?initial():initial,()=>{}],useEffect(){},useRef:current=>({current}),useSyncExternalStore:(_subscribe,_read,server)=>server()};
  if(name==='react/jsx-runtime')return require(name);
  if(name==='@/lib/media/photo-retry')return{usePhotoRetry:src=>({src,attempt:0,retrying:false,failed:false,key:src,onError(){},onLoad(){}})};
  if(name==='next-intl')return {useLocale:()=>locale,useTranslations:namespace=>createTranslator({locale,messages,namespace})};
  if(name==='@/i18n/format')return formats;
  if(name==='@/lib/nutrition/totals')return totals;
  if(name==='@/lib/foods/refs')return refs;
  if(name==='@/components/FoodTableCredits')return {default:()=>null};
  if(name==='@/lib/posts/days')return {dateInZone,shiftDay,validZone};
  if(name==='@/lib/theme/tokens')return {tokens};
  if(name==='next/link')return {default:'a'};
  if(name==='@/lib/ui/use-desktop')return {useDesktop:()=>true};
  if(name==='@/components/LocalTime')return {useDeviceTimeZone:()=> 'UTC'};
  if(name==='@/lib/time/local')return {formatLocalTime:()=>''};
  if(name==='@/lib/intake/intake')return {intakeLine:()=>''};
  if(name==='@/lib/posts/day-summary')return {daySummaryView};

  if(name==='@/components/ResultsCard')return {ResultsCard:()=>null};
  if(name==='@/components/MedEntries')return {default:()=>null};
  if(name==='@/components/ui/Icon')return {Icon:()=>null};
  throw Error(name);
 }});
 return renderToStaticMarkup(React.createElement(exports.default,file==='DesktopToday.tsx'?{initial:day,zone:'UTC'}:{day,zone:'UTC',onClose(){},onDay(){},cell(){}}));
}
const trace={name:'Trace',calories:10,protein_g:null,carbs_g:null,fat_g:null,micronutrients:[1003,1005,1004].map(nutrientId=>({nutrientId,value:null,basis:'portion',marker:'trace'}))};
const zero={name:'Measured zero',calories:0,protein_g:0,carbs_g:0,fat_g:0};
for(const locale of ['en','ja'])for(const file of ['DesktopToday.tsx','StoryPlayer.tsx']){
 const messages=JSON.parse(fs.readFileSync(new URL('../messages/'+locale+'.json',import.meta.url)));
 const macroClass=file==='DesktopToday.tsx'?'text-[16px] font-semibold tabular-nums':'text-day-macro tabular-nums';
 const macroValues=html=>[...html.matchAll(/<p class="([^"]*)">([^<]*)<\/p>/g)].filter(match=>match[1]===macroClass).map(match=>match[2]);
 const day=items=>({date:'2026-11-25',totals:totals.sumNutrition(items),posts:[],pending:0,intake:{waterMl:0,caffeineMg:0}});
 test(locale+' '+file+' shows trace-only macros as trace, not measured zero',()=>{
  assert.deepEqual(macroValues(render(file,locale,day([trace]))),Array(3).fill(messages.nutrition.trace));
 });
 test(locale+' '+file+' preserves measured zero plus trace with its note',()=>{
  const html=render(file,locale,day([trace,zero]));
  assert.deepEqual(macroValues(html),Array(3).fill('0 g'));
  assert.ok(html.includes(messages.nutrition.includesTraceAmounts));
 });
}
