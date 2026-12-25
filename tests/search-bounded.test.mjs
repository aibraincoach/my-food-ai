import test from 'node:test';import assert from 'node:assert/strict';
import vm from 'node:vm';import ts from 'typescript';import {readFileSync} from 'node:fs';
import {createTranslator} from 'next-intl';
import {MealSearchRefused,readMealSearch} from '../src/lib/search/client.ts';
import {displayItemName} from '../src/lib/nutrition/app-name.ts';
import {SEARCH_CLIENT_TIMEOUT_MS,SEARCH_SERVER_TIMEOUT_MS} from '../src/lib/search/deadline.ts';
const messages=JSON.parse(readFileSync('messages/en.json','utf8'));
const turn=()=>new Promise(setImmediate);
const apiText=(body,missing)=>messages.api[body?.message_code??missing];
function mount(query){
 const cells=[],translations=new Map(),pending=[];let index=0;const events=Object.assign(new EventTarget(),{location:{search:''}});
 const same=(a,b)=>a&&b&&a.length===b.length&&a.every((v,i)=>v===b[i]);
 const hooks={useState(initial){const i=index++;cells[i]??={value:typeof initial==='function'?initial():initial};return[cells[i].value,v=>cells[i].value=typeof v==='function'?v(cells[i].value):v];},useRef(current){const i=index++;cells[i]??={current};return cells[i];},useCallback(fn,deps){const i=index++;if(!same(cells[i]?.deps,deps))cells[i]={value:fn,deps};return cells[i].value;},useEffect(fn,deps){const i=index++;if(!same(cells[i]?.deps,deps))pending.push(()=>{cells[i]?.cleanup?.();cells[i]={deps,cleanup:fn()};});}};
 const jsx={jsx:(type,props)=>({type,props}),jsxs:(type,props)=>({type,props})},exports={};
 const code=ts.transpileModule(readFileSync('src/components/SearchBox.tsx','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText;
 vm.runInNewContext(code,{exports,window:events,AbortController,URLSearchParams,require(name){
  if(name==='react')return hooks;if(name==='react/jsx-runtime')return jsx;
  if(name==='@/lib/search/client')return{MealSearchRefused,readMealSearch};
  if(name==='@/i18n/api-error-text')return{useApiFailureText:()=>apiText};
  if(name==='@/lib/nutrition/app-name')return{displayItemName};
  if(name==='next-intl')return{useLocale:()=> 'en',useTranslations:namespace=>{if(!translations.has(namespace))translations.set(namespace,createTranslator({locale:'en',namespace,messages}));return translations.get(namespace);}};
  if(name==='@/lib/theme/tokens')return{tokens:{spacing:{'icon-small':16,grid:4}}};
  if(name==='@/lib/nutrition/totals')return{hasNutrientTrace:()=>false};
  if(name==='@/lib/intake/drink-volume')return{photoDrinkVolume:()=>null};
  if(name==='@/lib/posts/summary-line')return{summaryLine:()=>''};
  if(name==='@/i18n/format')return{formatDate:()=>'',formatEnergy:String,formatNutrient:String,formatPortion:String};
  if(name==='next/link'||name.startsWith('@/components/')||name==='./LiveNutritionCard')return{default:name,Icon:'Icon'};
  throw Error('Unexpected fixture dependency '+name);
 }});
 return{render(){index=0;const tree=exports.default({initialQuery:query});for(const fn of pending.splice(0))fn();return tree;},deleted(id){events.dispatchEvent(Object.assign(new Event('post-deleted'),{detail:{id}}));},close(){for(const cell of cells)cell?.cleanup?.();}};
}
const text=node=>typeof node==='string'?node:typeof node==='number'?String(node):!node?'':Array.isArray(node)?node.map(text).join(''):text(node.props?.children);
for(const query of ['Submission demo 2026-12-12','2026-12-12','Dec 12'])test('actual SearchBox settles date-like input into no results: '+query,async t=>{
 t.mock.method(globalThis,'fetch',async(_url,options)=>{assert.ok(options.signal);return Response.json({posts:[],truncated:false});});
 const app=mount(query);app.render();for(let i=0;i<5;i++)await turn();const result=text(app.render());assert.ok(!result.includes(messages.search.searching));assert.ok(result.includes(messages.search.noMeals));app.close();
});
for(const mode of ['HTTP failure','stalled headers','stalled body'])test('actual SearchBox shows existing error after '+mode,async t=>{
 t.mock.timers.enable({apis:['setTimeout']});
 t.mock.method(globalThis,'fetch',async(_url,{signal})=>{
  const stalled=()=>new Promise((_resolve,reject)=>signal.addEventListener('abort',()=>reject(signal.reason),{once:true}));
  return mode==='HTTP failure'?new Response(null,{status:503}):mode==='stalled headers'?stalled():{ok:true,json:stalled};
 });
 const app=mount('Submission demo 2026-12-12');app.render();for(let i=0;i<5;i++)await turn();
 if(mode!=='HTTP failure')assert.ok(text(app.render()).includes(messages.search.searching));
 t.mock.timers.tick(SEARCH_CLIENT_TIMEOUT_MS);for(let i=0;i<5;i++)await turn();const result=text(app.render());assert.ok(result.includes(messages.search.failed));assert.ok(!result.includes(messages.search.searching));app.close();
});
const find=(node,predicate)=>{if(Array.isArray(node)){for(const child of node){const result=find(child,predicate);if(result)return result;}}else if(node?.props){if(predicate(node))return node;return find(node.props.children,predicate);}return null;};
test('superseding a stalled query cancels it without replacing the newer result with an error',async t=>{
 let firstSignal,calls=0;
 t.mock.method(globalThis,'fetch',async(_url,{signal})=>{calls++;if(calls===1){firstSignal=signal;return new Promise((_resolve,reject)=>signal.addEventListener('abort',()=>reject(signal.reason),{once:true}));}return Response.json({posts:[],truncated:false});});
 const app=mount('first');let tree=app.render();await turn();find(tree,n=>n.type==='input').props.onChange({target:{value:'second'}});tree=app.render();find(tree,n=>n.type==='form').props.onSubmit({preventDefault(){}});for(let i=0;i<6;i++)await turn();
 assert.equal(firstSignal.aborted,true);assert.equal(calls,2);const result=text(app.render());assert.ok(result.includes(messages.search.noMeals));assert.ok(!result.includes(messages.search.failed));app.close();
});
test('at the hourly limit the screen says so and that searching by name still works',async t=>{
 t.mock.method(globalThis,'fetch',async()=>Response.json({message_code:'searchLimitReached'},{status:429}));
 const app=mount('my biggest dinner');app.render();for(let i=0;i<5;i++)await turn();
 const shown=text(app.render());assert.ok(shown.includes(messages.api.searchLimitReached));assert.ok(!shown.includes(messages.search.failed));app.close();
});
test('deleting a meal does not run the search again',async t=>{
 let requests=0;t.mock.method(globalThis,'fetch',async()=>{requests++;return Response.json({posts:[],truncated:false});});
 const app=mount('my biggest dinner');app.render();for(let i=0;i<5;i++)await turn();app.render();
 app.deleted('gone');for(let i=0;i<5;i++)await turn();assert.equal(requests,1);app.close();
});
test('unmount cancels the current browser query',async t=>{
 let supplied;t.mock.method(globalThis,'fetch',async(_url,{signal})=>{supplied=signal;return new Promise((_resolve,reject)=>signal.addEventListener('abort',()=>reject(signal.reason),{once:true}));});
 const app=mount('first');app.render();await turn();app.close();assert.equal(supplied.aborted,true);await turn();
});

test('measured policy leaves three seconds between server and browser deadlines',()=>{assert.equal(SEARCH_SERVER_TIMEOUT_MS,37_000);assert.equal(SEARCH_CLIENT_TIMEOUT_MS,40_000);});
