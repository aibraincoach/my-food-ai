import {createTranslator} from 'next-intl';
import {renderFailureMessage} from '../src/i18n/failure-code.ts';
import * as savedReadiness from '../src/lib/posts/saved-readiness.ts';
import test from 'node:test';import assert from 'node:assert/strict';import vm from 'node:vm';import {readFileSync} from 'node:fs';import ts from 'typescript';import * as failures from '../src/lib/posts/capture-failure.ts';import * as display from '../src/i18n/display-error.ts';
function saved({locale}={}){
 const messages=locale?JSON.parse(readFileSync(new URL('../messages/'+locale+'.json',import.meta.url),'utf8')):null;
 const translate=namespace=>messages?createTranslator({locale,messages,namespace,onError(error){throw error;}}):key=>key;
 const failureText=(code,values)=>messages?renderFailureMessage(code,values,{api:translate('api'),capture:translate('capture')}):code;
 const slots=[],effects=[],listeners=new Map(),requests=[],timers=new Map(),events=[],refreshes=[];let index=0,timerId=0,tree;
 const react={useRef(value){const i=index++;return slots[i]??(slots[i]={current:value});},useState(value){const i=index++;if(!(i in slots))slots[i]=value;return[slots[i],next=>{slots[i]=typeof next==='function'?next(slots[i]):next;}];},useCallback:fn=>fn,useEffect(fn,deps){const i=index++,old=slots[i];if(!old||deps.some((value,n)=>value!==old.deps[n])){old?.cleanup?.();slots[i]={deps};effects.push(()=>slots[i].cleanup=fn());}}};
 const exports={},code=ts.transpileModule(readFileSync(new URL('../src/components/SavedMealListeners.tsx',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES2022}}).outputText;
 vm.runInNewContext(code,{exports,AbortController,URLSearchParams,Set,TypeError,CustomEvent:class{constructor(type,init){this.type=type;this.detail=init.detail;}},setTimeout:fn=>{const id=++timerId;timers.set(id,fn);return id;},clearTimeout:id=>timers.delete(id),fetch:(url,options)=>new Promise((resolve,reject)=>requests.push({url,options,resolve,reject})),window:{dispatchEvent:event=>{events.push(event);listeners.get(event.type)?.(event);return true;},addEventListener:(name,fn)=>listeners.set(name,fn),removeEventListener:name=>listeners.delete(name)},require(name){if(name==='react')return react;if(name==='next-intl')return{useTranslations:translate};if(name==='next/navigation')return{usePathname:()=>'/profile',useRouter:()=>({refresh(){refreshes.push(events.map(event=>event.type));}})};if(name==='@/i18n/failure-messages')return{useFailureMessages:()=>failureText};if(name==='@/lib/posts/capture-failure')return failures;if(name==='@/lib/posts/saved-readiness')return savedReadiness;if(name==='@/i18n/display-error')return display;if(name==='react/jsx-runtime')return{jsx:(type,props)=>({type,props}),jsxs:(type,props)=>({type,props})};return new Proxy({},{get:()=>()=>null});}});
 return{messages,requests,events,refreshes,async reject(request,error){request.reject(error);await new Promise(resolve=>setImmediate(resolve));},get tree(){return tree;},event:(name,detail)=>listeners.get(name)?.({detail}),async reply(request,body,ok=true){request.resolve({ok,json:async()=>body});await new Promise(resolve=>setImmediate(resolve));},flushTimers(){for(const[id,fn]of timers){timers.delete(id);fn();}},async page(request,meals,next=null){request.resolve({ok:true,json:async()=>({meals,next})});await new Promise(resolve=>setImmediate(resolve));},render(){index=0;tree=exports.default();for(const run of effects.splice(0))run();return tree.props.children[0].props;}};
}
test('Saved search debounces, aborts older results, and closing cancels an unissued search',async()=>{
 const p=saved();p.render();p.event('open-saved');p.render();await p.page(p.requests[0],[{id:'initial'}],'next');let view=p.render();assert.equal(view.meals[0].id,'initial');
 view.onSearch('o');view=p.render();view.onSearch('old');view=p.render();assert.equal(p.requests.length,1,'typing alone has issued no search');p.flushTimers();assert.equal(p.requests.length,2);const old=p.requests[1];assert.match(old.url,/q=old/);
 view.onSearch('new');view=p.render();assert.equal(old.options.signal.aborted,true);p.flushTimers();const current=p.requests[2];await p.page(current,[{id:'new'}]);await p.page(old,[{id:'stale'}]);view=p.render();assert.equal(view.meals[0].id,'new');
 view.onSearch('cancelled');view=p.render();view.onClose();p.render();p.flushTimers();assert.equal(p.requests.length,3,'closing removes the pending debounce');
});


test('renaming a loaded deep Saved snapshot patches its id without dropping pages or rereading page one',async()=>{
 const p=saved();p.render();
 // A save exposes the existing rename action; opening Saved loads its pages.
 p.event('save-meal',{postId:'post-2',savedMealId:null,previousSaved:false});
 await p.reply(p.requests[0],{id:'2',name:'old'});await p.page(p.requests[1],[{id:'1',name:'first'}],'cursor1');p.render();
 p.event('open-saved');await p.page(p.requests[2],[{id:'1',name:'first'}],'cursor1');let view=p.render();view.onMore();
 await p.page(p.requests[3],[{id:'2',name:'old',source_post_id:'post-2',items:[{name:'snapshot'}],last_logged_at:'original'}],'cursor2');p.render();
 const toast=p.tree.props.children[2];toast.props.children[1].props.onClick();p.render();
 const sheet=p.tree.props.children.at(-1),children=sheet.props.children;children[1].props.onChange({target:{value:'renamed'}});p.render();
 const submit=p.tree.props.children.at(-1).props.children[2].props.onClick();await p.reply(p.requests[4],{id:'2',name:'renamed'});await submit;view=p.render();
 assert.deepEqual(Array.from(view.meals,meal=>meal.id),['1','2']);assert.equal(view.meals[1].name,'renamed');assert.equal(view.meals[1].last_logged_at,'original');assert.equal(view.meals[1].items[0].name,'snapshot');assert.equal(p.requests.length,5,'rename must not refresh the first page');
 view.onMore();assert.match(p.requests.at(-1).url,/cursor=cursor2/);
});

test('actual save and unsave handler owns exactly one SSR refresh after each id-only invalidation',async()=>{
 const p=saved();p.render();const add={postId:'post-2',savedMealId:null,previousSaved:false};
 p.event('save-meal',add);p.event('save-meal',add);assert.equal(p.requests.length,1,'one in-flight save per post');
 await p.reply(p.requests[0],{id:'saved-2',name:'Water'});
 assert.equal(p.refreshes.length,1);assert.equal(p.refreshes[0].at(-1),'post-updated','dispatch invalidation before the owner refresh');
 assert.equal(p.events.find(event=>event.type==='post-updated').detail.id,'post-2');assert.equal(p.requests[1].url,'/api/saved?q=','Saved list has its separate refresh');
 p.event('save-meal',{postId:'post-2',savedMealId:'saved-2',previousSaved:true});assert.equal(p.requests[2].options.method,'DELETE');await p.reply(p.requests[2],{});
 assert.equal(p.refreshes.length,2,'one additional SSR refresh, not one per subscriber');assert.equal(p.requests[1].options.signal.aborted,true,'new Saved refresh cancels the prior list read');assert.equal(p.events.filter(event=>event.type==='post-updated').length,2);
});
test('failed save does not invalidate Profile or request a successful-mutation SSR refresh',async()=>{
 const p=saved();p.render();p.event('save-meal',{postId:'post-2',savedMealId:null,previousSaved:false});await p.reply(p.requests[0],{},false);
 assert.equal(p.refreshes.length,0);assert.equal(p.events.some(event=>event.type==='post-updated'),false);assert.equal(p.events.find(event=>event.type==='save-meal-result').detail.failed,true);
});


for(const locale of ['en','ja'])for(const action of ['search','more','retry'])for(const kind of ['auth','saved','network','missing'])test(`${locale}: Saved ${action} preserves the specific ${kind} failure message`,async()=>{
 const p=saved({locale});p.render();p.event('open-saved');p.render();await p.page(p.requests[0],[{id:'kept'}],'tail');let view=p.render();
 if(action==='search'){view.onSearch('tea');p.render();p.flushTimers();}
 else if(action==='more')view.onMore();
 else{view.onMore();await p.reply(p.requests.at(-1),{message_code:'route_f113aa0fb999'},false);view=p.render();assert.equal(view.error,p.messages.api.route_f113aa0fb999);view.onRetry();}
 const failed=p.requests.at(-1);
 if(kind==='network')await p.reject(failed,new TypeError('raw private network detail'));
 else await p.reply(failed,kind==='missing'?{}:{message_code:kind==='auth'?'route_ac6a88b19530':'route_f113aa0fb999'},false);
 view=p.render();const expected=kind==='network'?p.messages.capture.the_connection_dropped:kind==='auth'?p.messages.api.route_ac6a88b19530:p.messages.api.route_f113aa0fb999;
 assert.equal(view.error,expected);assert.equal(view.loading,false);assert.ok(!view.error.includes('raw private'));
 if(action!=='search')assert.equal(view.meals[0].id,'kept');
});


for(const locale of ['en','ja'])test(`${locale}: an overlong Saved name search explains the existing 80-character limit without a request`,async()=>{
 const p=saved({locale});p.render();p.event('open-saved');p.render();await p.page(p.requests[0],[]);let view=p.render();
 view.onSearch('pending');p.render();view=p.render();view.onSearch('x'.repeat(81));view=p.render();p.flushTimers();
 assert.equal(p.requests.length,1);assert.equal(view.loading,false);assert.equal(view.error,p.messages.api.route_580d430e99ac);
 view.onRetry();await new Promise(resolve=>setImmediate(resolve));view=p.render();assert.equal(p.requests.length,1);assert.equal(view.error,p.messages.api.route_580d430e99ac);
});
