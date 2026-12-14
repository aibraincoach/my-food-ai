import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import {DisplayError} from '../src/i18n/display-error.ts';

test('a valid replacement waits through the existing busy period then removes the old photo once',async()=>{
 const window=new EventTarget(),slots=[],effects=[],timers=new Map();let cursor=0,requests=0,refreshes=0,nextTimer=0;
 const jsx=(type,props)=>({type,props}),translator=key=>key,router={refresh(){refreshes++;}};
 const hooks={useState(value){const i=cursor++;slots[i]??={value};return[slots[i].value,value=>{slots[i].value=typeof value==='function'?value(slots[i].value):value;}];},useRef(value){const i=cursor++;return slots[i]??={current:value};},useEffect(fn){cursor++;effects.push(fn);}};
 const noop=()=>null;
 const imports={react:hooks,'react/jsx-runtime':{jsx,jsxs:jsx},'next-intl':{useTranslations:()=>translator,useLocale:()=> 'en'},'next/navigation':{useRouter:()=>router},'@/i18n/display-error':{DisplayError},'@/i18n/format':{formatEnergy:String,formatNumber:(_locale,value)=>String(value)},'@/lib/nutrition/totals':{toNumber:Number,hasNutrientTrace:()=>false}};
 const exports={};
 vm.runInNewContext(ts.transpileModule(readFileSync(new URL('../src/components/Carousel.tsx',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES2022}}).outputText,{exports,require:name=>imports[name]??new Proxy({default:noop},{get:(obj,key)=>obj[key]??noop}),window,CustomEvent,fetch:async(url,init)=>{assert.match(url,/media_id=old$/);assert.equal(init.method,'DELETE');requests++;return requests===1?Response.json({code:'leftovers_removal_busy'},{status:409}):new Response(null,{status:204});},setTimeout:(fn,ms)=>{assert.equal(ms,2000);timers.set(++nextTimer,fn);return nextTimer;},clearTimeout:id=>timers.delete(id)});
 cursor=0;const tree=exports.default({slides:[{id:'food',url:'/food',kind:'photo'},{id:'old',url:'/old',kind:'photo',not_eaten:true}],caption:'Meal',postId:'post',modelCommentId:null,fingerprint:null,nutrition:null,items:[]});const cleanups=effects.map(fn=>fn());
 const nodes=node=>!node?[]:Array.isArray(node)?node.flatMap(nodes):typeof node==='object'?[node,...nodes(node.props?.children)]:[];
 const replace=nodes(tree).find(node=>node.type==='button'&&node.props.children==='replacePhoto');assert.ok(replace);
 replace.props.onClick({currentTarget:{closest:()=>({removeAttribute(){}})}});
 window.dispatchEvent(new CustomEvent('post-created',{detail:{id:'post'}}));await new Promise(resolve=>setImmediate(resolve));
 assert.equal(requests,1);assert.equal(refreshes,0);assert.equal(timers.size,1,'reuse existing bounded wait, not another model submission');
 let removed=0;window.addEventListener('media-removed',event=>{assert.equal(event.detail.mediaId,'old');removed++;});
 window.dispatchEvent(new CustomEvent('post-ready',{detail:{id:'post'}}));await new Promise(resolve=>setImmediate(resolve));
 assert.equal(requests,2);assert.equal(removed,1);assert.equal(refreshes,1);assert.equal(timers.size,0);
 window.dispatchEvent(new CustomEvent('post-ready',{detail:{id:'post'}}));await new Promise(resolve=>setImmediate(resolve));assert.equal(requests,2);
 for(const cleanup of cleanups)cleanup?.();
});

test('#1771: the Leftovers tile follows the photos still shown, so removing the only food photo hides it', () => {
 const window = new EventTarget(), slots = [], effects = []; let cursor = 0;
 const jsx = (type, props) => ({type, props}), translator = key => key;
 const hooks = {useState(value) {const i = cursor++; slots[i] ??= {value}; return [slots[i].value, value => {slots[i].value = typeof value === 'function' ? value(slots[i].value) : value;}];}, useRef(value) {const i = cursor++; return slots[i] ??= {current: value};}, useEffect(fn) {cursor++; effects.push(fn);}};
 const noop = () => null;
 const imports = {react: hooks, 'react/jsx-runtime': {jsx, jsxs: jsx}, 'next-intl': {useTranslations: () => translator, useLocale: () => 'en'}, 'next/navigation': {useRouter: () => ({refresh() {}})}, '@/i18n/display-error': {DisplayError}, '@/i18n/format': {formatEnergy: String, formatNumber: (_locale, value) => String(value)}, '@/lib/nutrition/totals': {toNumber: Number, hasNutrientTrace: () => false}};
 const exports = {};
 vm.runInNewContext(ts.transpileModule(readFileSync(new URL('../src/components/Carousel.tsx', import.meta.url), 'utf8'), {compilerOptions: {module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022}}).outputText, {exports, require: name => name === '@/lib/posts/food-photo' ? {hasFoodPhoto: media => Boolean(media?.some(item => item.kind === 'photo' && item.not_eaten !== true))} : imports[name] ?? new Proxy({default: noop}, {get: (obj, key) => obj[key] ?? noop}), window, CustomEvent});
 const props = {slides: [{id: 'food', url: '/food', kind: 'photo'}, {id: 'card', url: '/card', kind: 'card'}], caption: 'Meal', postId: 'post', modelCommentId: null, fingerprint: null, nutrition: null, items: [], canAddNotEaten: true};
 const render = () => {cursor = 0; effects.length = 0; return exports.default(props);};
 const nodes = node => !node ? [] : Array.isArray(node) ? node.flatMap(nodes) : typeof node === 'object' ? [node, ...nodes(node.props?.children)] : [];
 const tile = tree => nodes(tree).find(node => node.type === 'button' && /leftovers:\s*true/.test(String(node.props.onClick)));
 assert.ok(tile(render()), 'a meal with a food photo offers Leftovers');
 effects.forEach(fn => fn());
 window.dispatchEvent(new CustomEvent('media-removed', {detail: {id: 'post', mediaId: 'food'}}));
 assert.equal(tile(render()), undefined, 'with its food photo removed, the meal offers no Leftovers');
});
