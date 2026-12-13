import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import ts from 'typescript';
import {readFileSync} from 'node:fs';
const source=ts.transpileModule(readFileSync(new URL('../src/components/social/PublicFeed.tsx',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText;
function fixture(responses){
 const signals=[],exports={},cells=[],effects=[],observers=[],events=new Map(),timers=new Map();let index=0,count=0,timerId=0,tree;
 const jsx=(type,props)=>{if(props?.ref)props.ref.current={};return{type,props};};
 const react={useState(initial){const i=index++;cells[i]??={value:initial};return[cells[i].value,next=>{cells[i].value=typeof next==='function'?next(cells[i].value):next;}];},useRef(initial){const i=index++;return cells[i]??={current:initial};},useCallback(fn,deps){const i=index++;if(!cells[i]||deps.some((d,n)=>d!==cells[i].deps[n]))cells[i]={fn,deps};return cells[i].fn;},useEffect(fn,deps){const i=index++;if(!cells[i]||deps.some((d,n)=>d!==cells[i].deps[n])){const old=cells[i];cells[i]={deps};effects.push(()=>{old?.cleanup?.();cells[i].cleanup=fn();});}}};
 const deps={'./PublicMealPreview':{default:'public-meal-preview'},'@/components/LocalTime':{LocalTime:'local-time'},'react':react,'react/jsx-runtime':{jsx,jsxs:jsx},'next/link':{default:'a'},'next-intl':{useLocale:()=>'en',useTimeZone:()=>'UTC',useTranslations:()=>k=>k},'@/i18n/format':{formatDate:()=> '12:34'}};
 vm.runInNewContext(source,{exports,Date,AbortController,Promise,setTimeout:fn=>{const id=++timerId;timers.set(id,fn);return id;},clearTimeout:id=>timers.delete(id),window:{addEventListener:(name,fn)=>events.set(name,fn),removeEventListener:name=>events.delete(name)},IntersectionObserver:class{constructor(fn){this.fn=fn;observers.push(this);}observe(){}disconnect(){}},fetch:async(_url,options)=>{signals.push(options.signal);const result=responses[Math.min(count++,responses.length-1)];return {ok:result===200,status:result,json:async()=>({cards:[],next:null})};},require:name=>{assert.ok(deps[name],name);return deps[name];}});
 const initial={cards:[],next:'hidden-selected-cursor'};
 const render=()=>{index=0;tree=exports.default({initial});for(const fn of effects.splice(0))fn();return tree;};render();
 const settle=async()=>{for(let i=0;i<8;i++)await new Promise(setImmediate);render();};
 return {render,settle,events,timers,signals,get count(){return count;},enter(){observers.at(-1).fn([{isIntersecting:true}]);},async tick(){for(const[id,fn]of[...timers]){timers.delete(id);fn();}await settle();},unmount(){for(const cell of cells)cell?.cleanup?.();}};
}
test('an intersecting empty page recovers a transient503 without scrolling or a More button',async()=>{
 const f=fixture([503,200]);f.enter();await f.settle();await f.tick();assert.equal(f.count,2);assert.doesNotMatch(JSON.stringify(f.render()),/loadFailed/);assert.equal(JSON.stringify(f.render()).includes('button'),false);f.unmount();
});
test('persistent errors stop bounded automatic retries but focus/online can recover the same cursor',async()=>{
 const f=fixture([503,503,200]);f.enter();await f.settle();await f.tick();assert.equal(f.count,2);await f.tick();assert.equal(f.count,2);assert.match(JSON.stringify(f.render()),/loadFailed/);
 f.events.get('online')?.();await f.settle();assert.equal(f.count,3);assert.doesNotMatch(JSON.stringify(f.render()),/loadFailed/);f.unmount();
});

test('unmount cancels the delayed recovery and removes resume listeners',async()=>{
 const f=fixture([503,200]);f.enter();await f.settle();assert.equal(f.count,1);assert.equal(f.timers.size,1);
 f.events.get('online')?.();assert.equal(f.count,1,'same-cursor admission stays single flight');
 f.unmount();assert.equal(f.signals[0].aborted,true);assert.equal(f.timers.size,0);assert.equal(f.events.size,0);await f.tick();assert.equal(f.count,1);
});
