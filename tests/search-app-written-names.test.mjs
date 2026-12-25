import test from 'node:test';import assert from 'node:assert/strict';import ts from 'typescript';import {readFileSync} from 'node:fs';import {createTranslator} from 'next-intl';
import * as appNames from '../src/lib/nutrition/app-name.ts';import * as totals from '../src/lib/nutrition/totals.ts';import * as format from '../src/i18n/format.ts';import {photoDrinkVolume} from '../src/lib/intake/drink-volume.ts';import {summaryLine} from '../src/lib/posts/summary-line.ts';import {tokens} from '../src/lib/theme/tokens.ts';
for(const locale of ['en','ja'])test('actual desktop search formats new/legacy app names and leaves typed literal unchanged: '+locale,()=>{
 const person='謎のカクテル',typed=person+' (unknown cocktail)';
 const facts={portion_grams:null,portion_text:'amount not specified',calories:null,protein_g:null,carbs_g:null,fat_g:null,micronutrients:[]};
 const post={id:'p',caption:'Caption control',eaten_at:'2026-12-09T12:00:00Z',kind:'meal',status:'ready',items:[{...facts,id:'new',name:person,appName:{key:'unknownCocktail',name:person}},{...facts,id:'legacy',name:typed,appName:{key:'unknownCocktail',name:person}},{...facts,id:'typed',name:typed,appName:null}]};
 const messages=JSON.parse(readFileSync(new URL('../messages/'+locale+'.json',import.meta.url))),intl={useLocale:()=>locale,useTranslations:namespace=>createTranslator({locale,messages,namespace})};
 const out={},jsx={jsx:(type,props)=>({type,props}),jsxs:(type,props)=>({type,props})};let state=0;
 const code=ts.transpileModule(readFileSync(new URL('../src/components/SearchBox.tsx',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText;
 new Function('require','exports',code)(name=>{
  if(name==='react')return{useState:value=>[state++===1?[post]:typeof value==='function'?value():value,()=>{}],useEffect(){},useCallback:fn=>fn,useRef:()=>({current:null})};
  if(name==='@/lib/search/client')return{readMealSearch:async()=>{throw Error('Search effect not used by presentation fixture');}};
  if(name==='react/jsx-runtime')return jsx;if(name==='next-intl')return intl;if(name==='@/i18n/api-error-text')return{useApiFailureText:()=>()=>''};if(name==='@/i18n/format')return format;
  if(name==='@/lib/nutrition/totals')return totals;if(name==='@/lib/nutrition/app-name')return appNames;if(name==='@/lib/intake/drink-volume')return{photoDrinkVolume};if(name==='@/lib/posts/summary-line')return{summaryLine};if(name==='@/lib/theme/tokens')return{tokens};
  if(name==='next/link'||name.startsWith('@/components/')||name.startsWith('./'))return{default:()=>null,Icon:()=>null};throw Error('Unexpected search dependency '+name);
 },out);
 const text=node=>typeof node==='string'?node:typeof node==='number'?String(node):!node?'':Array.isArray(node)?node.map(text).join(''):text(node.props?.children);
 const tree=out.default({});const rendered=text(tree);const expected=locale==='en'?typed:person+'（不明なカクテル）';const nodes=n=>!n||typeof n!=='object'?[]:Array.isArray(n)?n.flatMap(nodes):[n,...nodes(n.props?.children)];const itemRows=nodes(tree).filter(n=>n.type==='p'&&typeof n.props?.children==='string'&&n.props.children.startsWith(person)).map(n=>n.props.children.split(' · ')[0]);assert.deepEqual(itemRows,[expected,expected,typed]);assert.ok(!rendered.includes('amount not specified'),'raw unknown portion is not reader text');
});
