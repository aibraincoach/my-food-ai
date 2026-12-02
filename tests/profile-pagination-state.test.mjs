import test from 'node:test';import assert from 'node:assert/strict';import vm from 'node:vm';import {readFileSync} from 'node:fs';import ts from 'typescript';
function grid(){
 const slots=[],effects=[],listeners=new Map(),requests=[];let index=0,observe;
 const react={useRef(value){const i=index++;return slots[i]??(slots[i]={current:value});},useState(value){const i=index++;if(!(i in slots))slots[i]=value;return[slots[i],next=>{slots[i]=typeof next==='function'?next(slots[i]):next;}];},useCallback:fn=>fn,useEffect(fn,deps){const i=index++,old=slots[i];if(!old||deps.some((value,n)=>value!==old.deps[n])){old?.cleanup?.();slots[i]={deps};effects.push(()=>slots[i].cleanup=fn());}}};
 const exports={},code=ts.transpileModule(readFileSync(new URL('../src/components/ProfileGrid.tsx',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES2022}}).outputText;
 vm.runInNewContext(code,{exports,AbortController,Set,fetch:(url,options)=>new Promise(resolve=>requests.push({url,options,resolve})),window:{addEventListener:(name,fn)=>listeners.set(name,fn),removeEventListener:name=>listeners.delete(name)},IntersectionObserver:class{constructor(fn){observe=fn;}observe(){}disconnect(){}},require(name){if(name==='react')return react;if(name==='next-intl')return{useTranslations:()=>key=>key};if(name==='./ProfileGridTiles')return{ProfileGridTiles:'tiles'};if(name==='react/jsx-runtime')return{jsx:(type,props)=>({type,props}),jsxs:(type,props)=>({type,props})};throw Error(name);}});
 return{requests,event:name=>listeners.get(name)?.(),async page(rows,next){requests.at(-1).resolve({ok:true,json:async()=>({posts:rows,next})});await new Promise(resolve=>setImmediate(resolve));},render(initialPage){index=0;const node=exports.ProfileGrid({initialPage});const children=node.props.children;if(children?.props.ref)children.props.ref.current={};for(const run of effects.splice(0))run();return node;},intersect(){observe([{isIntersecting:true}]);}};
}
test('ordinary modal SSR keeps loaded pages; mutation resets pages and rejects an older in-flight response',async()=>{
 const p=grid(),first={posts:[{id:'1'}],next:'cursor1'};
 p.render(first);p.intersect();await p.page([{id:'2'}],'cursor2');let node=p.render(first);assert.deepEqual(Array.from(node.props.posts,post=>post.id),['1','2']);
 const modal={...first,posts:[...first.posts]};node=p.render(modal);node=p.render(modal);assert.equal(node.props.posts.length,2,'opening modal does not throw away a page');
 p.intersect();const old=p.requests.at(-1);p.event('post-deleted');assert.equal(old.options.signal.aborted,true,'abort at mutation, before SSR response');const refreshed={...first,posts:[...first.posts]};p.render(refreshed);node=p.render(refreshed);assert.equal(node.props.posts.length,1);assert.equal(old.options.signal.aborted,true);
 old.resolve({ok:true,json:async()=>({posts:[{id:'stale'}],next:null})});await new Promise(resolve=>setImmediate(resolve));node=p.render(refreshed);assert.deepEqual(Array.from(node.props.posts,post=>post.id),['1']);
});

test('a background progress event without an SSR refresh cannot freeze Profile paging',async()=>{
 const p=grid(),first={posts:[{id:'1'}],next:'cursor1'};p.render(first);p.event('post-readiness');p.render(first);p.intersect();assert.equal(p.requests.length,1,'next page is still requested after the event');await p.page([{id:'2'}],null);const node=p.render(first);assert.deepEqual(Array.from(node.props.posts,post=>post.id),['1','2']);
});
