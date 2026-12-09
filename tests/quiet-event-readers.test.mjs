import * as cancellationModule from '../src/lib/cancellation.ts';
import {threadVmRequire} from './fixtures/thread-vm-require.mjs';
import {tabReturnModule,returnToTab} from './fixtures/tab-return-module.mjs';
import {commentText} from '../src/lib/posts/comment-message.ts';
import {failureMessageKey} from '../src/lib/worker/failure-message.ts';
import {englishIntl,englishIntlServer} from './fixtures/english-intl.mjs';
import * as readingFormat from '../src/i18n/format.ts';
import test from 'node:test';import assert from 'node:assert/strict';import vm from 'node:vm';import ts from 'typescript';import{readFileSync}from'node:fs';import{correctionFeedback}from'../src/lib/posts/correction-feedback.ts';
const turn=()=>new Promise(r=>setImmediate(r));
function clock(){let now=1000,next=0;const timers=new Map();return{Date:class extends Date{constructor(value){super(value??now);}static now(){return now;}},setTimeout(fn,ms=0){timers.set(++next,{fn,at:now+ms});return next;},clearTimeout:id=>timers.delete(id),async advance(ms){for(let i=0;i<ms;i+=1000){now+=Math.min(1000,ms-i);for(const[id,timer]of[...timers])if(timer.at<=now){timers.delete(id);timer.fn();}await turn();}},timers};}
const compile=source=>ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText;
const jsx={jsx:(type,props)=>({type,props}),jsxs:(type,props)=>({type,props})};
test('QueueTicker performs no timed ticks for a nonempty global queue; focus wakes once',async()=>{
 const fake=clock(),events=new EventTarget(),effects=[];let ticks=0;const exports={};vm.runInNewContext(compile(readFileSync(new URL('../src/components/QueueTicker.tsx',import.meta.url),'utf8')),{exports,window:events,CustomEvent,AbortSignal,...fake,fetch:async()=>{ticks++;return Response.json({queued:3,running:0,traffic:'low'});},require:n=>{if(n==='@/lib/cancellation')return cancellationModule;if(n==='react')return{useEffect:fn=>effects.push(fn)};throw Error(n);}});
 exports.default();const cleanup=effects[0]();await turn();assert.equal(ticks,1);await fake.advance(600000);assert.equal(ticks,1);events.dispatchEvent(new Event('focus'));await turn();assert.equal(ticks,2);cleanup();
});
test('an unsettled upload card waits for the tab event or tab return, with no timed reads and no channel of its own (#1095)',async()=>{
 const fake=clock(),events=new EventTarget(),document=Object.assign(new EventTarget(),{hidden:false,visibilityState:'visible'}),effects=[];let reads=0;const update=()=>events.dispatchEvent(new CustomEvent('post-readiness',{detail:{id:'meal'}}));const post={id:'meal',status:'processing',items:[],slides:[]};const db={channel(){throw Error('#1095: an upload card opens no Realtime channel of its own');},removeChannel(){}};
 const source=readFileSync(new URL('../src/components/Feed.tsx',import.meta.url),'utf8');const component=source.slice(source.indexOf('function UploadHydratedCard('))+'\nexport {UploadHydratedCard};';const exports={};vm.runInNewContext(compile(component),{exports,window:events,document,CustomEvent,...fake,onTabReturn:tabReturnModule(events,document).onTabReturn,useState:initial=>[initial,()=>{}],useRef:current=>({current}),useEffect:fn=>effects.push(fn),createClient:()=>db,getPostCard:async()=>{reads++;return post;},getPendingItems:async()=>({pendingItems:[]}),uploadManager:{remove:async()=>{}},PostCard:()=>null,require:n=>{if(n==='@/lib/cancellation')return cancellationModule;if(n==='react/jsx-runtime')return jsx;throw Error(n);}});
 exports.UploadHydratedCard({post,upload:{postId:'meal',operationId:'upload'},header:null});const cleanup=effects[0]();await turn();assert.equal(reads,1);await fake.advance(600000);assert.equal(reads,1);events.dispatchEvent(new CustomEvent('post-readiness',{detail:{id:'another-meal'}}));await turn();assert.equal(reads,1);update();await turn();assert.equal(reads,2);returnToTab(document);await turn();assert.equal(reads,3);cleanup();
});
test('a thread consumes the server readiness snapshot and reads only independent comment events, never on a timer',async()=>{
 const fake=clock(),events=new EventTarget(),document=Object.assign(new EventTarget(),{visibilityState:'visible'}),effects=[],callbacks={};let state=0,loads=0;const client={rpc:async()=>({data:{fingerprint:'same'}}),from(table){const q={select(){return q;},eq(){return q;},maybeSingle:async()=>({data:table==='post_feedback'?null:{status:'processing',analysis_initialized_at:'done'},error:null})};return q;},channel(){const c={on(_type,filter,fn){callbacks[filter.event]=fn;return c;},subscribe(){return c;}};return c;},removeChannel(){}};const exports={};
 vm.runInNewContext(compile(readFileSync(new URL('../src/components/Thread.tsx',import.meta.url),'utf8')),{exports,window:events,document,Event,CustomEvent,...fake,require:threadVmRequire(name=>{if(name==='@/lib/client/tab-return')return tabReturnModule(events,document);
  if(name==='@/lib/posts/comment-message')return {commentText};
 if(name==='next-intl')return englishIntl;
 if(name==='next-intl/server')return englishIntlServer;
 if(name==='@/i18n/format')return readingFormat;
if(name==='react')return{useEffect:fn=>effects.push(fn),useCallback:fn=>fn,useRef:current=>({current}),useState:initial=>[state++===3?true:initial,()=>{}]};if(name==='react/jsx-runtime')return jsx;if(name==='next/navigation')return{useRouter:()=>({refresh(){}})};if(name==='@/lib/client/feedback-batch')return{requestFeedback:async()=>{const r=await client.from('post_feedback').select().eq().maybeSingle();if(r.error)throw r.error;return r.data;}};if(name==='@/lib/supabase/client')return{createClient:()=>client};if(name==='@/lib/posts/timeline')return{readPostComments:async()=>{loads++;return[];}};if(name==='@/lib/posts/correction-feedback')return{correctionFeedback};if(name==='@/components/DetailSecondary')return{useDetailSecondary:()=>null};if(name==='@/components/PostHandle')return{usePostHandle:()=> 'owner'};if(name==='@/components/useRemovalMenus')return{useRemovalMenus(){}};if(name==='@/lib/posts/comment-label')return{formatModelCommentLabels:s=>s};if(name==='@/lib/worker/failure-message')return{failureMessageKey};if(name==='@/lib/posts/delayed-action')return{delayAction(){throw Error('not used');}};if(name.startsWith('@/components/'))return{default:()=>null,LocalTime:()=>null};throw Error(name);})});
 exports.default({postId:'meal',initialComments:[],status:'failed',initialized:false});const cleanups=effects.map(fn=>fn());await turn();assert.equal(loads,0);await fake.advance(600000);assert.equal(loads,0);events.dispatchEvent(new CustomEvent('post-readiness',{detail:{id:'other'}}));await turn();assert.equal(loads,0);events.dispatchEvent(new CustomEvent('post-readiness',{detail:{id:'meal'}}));await turn();assert.equal(loads,0);callbacks.INSERT();await turn();assert.equal(loads,1);returnToTab(document);await turn();assert.equal(loads,1);for(const fn of cleanups)fn?.();
});

const find=(node,ok)=>{if(!node||typeof node!=='object')return null;if(Array.isArray(node)){for(const n of node){const f=find(n,ok);if(f)return f;}return null;}if(ok(node))return node;return find(node.props?.children,ok);};
const source=readFileSync(new URL('../src/components/Thread.tsx',import.meta.url),'utf8');
async function scenario(src){
 const events=new EventTarget(),document=Object.assign(new EventTarget(),{visibilityState:'visible'}),effects=[];
 let hook=0;const last=[];const statuses=['failed','queued'];let reads=0;let release;const gate=new Promise(r=>release=r);
 let startCommentRead;const client={from(){const q={select(){return q;},eq(){return q;},maybeSingle:async()=>({data:{status:statuses[Math.min(reads-1,1)],analysis_initialized_at:null,fail_reason:null},error:null})};return q;},channel(){const c={on(_type,_filter,fn){startCommentRead=fn;return c;},subscribe(){return c;}};return c;},removeChannel(){}};
 const exports={};
 vm.runInNewContext(compile(src),{exports,window:events,document,Event,CustomEvent,Promise,
  fetch:async url=>{assert.equal(url,'/api/posts/meal/retry');return new Response(null,{status:200});},
  require:threadVmRequire(name=>{
   if(name==='@/lib/client/tab-return')return tabReturnModule(events,document);
   if(name==='next-intl')return englishIntl;if(name==='next-intl/server')return englishIntlServer;if(name==='@/i18n/format')return readingFormat;
   // hook order: 0 accepted, 1 rows, 2 error, 3 waiting, 4 failed (forced true so Try again renders), 5 retrying
   if(name==='react')return{useEffect:fn=>effects.push(fn),useCallback:fn=>fn,useRef:current=>({current}),useState:initial=>{const i=hook++;last[i]=i===4?true:initial;return[last[i],v=>{last[i]=typeof v==='function'?v(last[i]):v;}];}};
   if(name==='react/jsx-runtime')return jsx;if(name==='next/navigation')return{useRouter:()=>({refresh(){}})};
   if(name==='@/lib/client/feedback-batch')return{requestFeedback:async()=>null};
   if(name==='@/lib/supabase/client')return{createClient:()=>client};
   if(name==='@/lib/posts/timeline')return{readPostComments:async()=>{reads++;if(reads===1)await gate;return[];}};
   if(name==='@/lib/posts/correction-feedback')return{correctionFeedback};
   if(name==='@/components/DetailSecondary')return{useDetailSecondary:()=>null};if(name==='@/components/PostHandle')return{usePostHandle:()=>'owner'};
   if(name==='@/components/useRemovalMenus')return{useRemovalMenus(){}};
   if(name==='@/lib/worker/failure-message')return{failureMessageKey};
   if(name==='@/lib/posts/delayed-action')return{delayAction(){throw Error('not used');}};
   if(name.startsWith('@/components/'))return{default:()=>null,LocalTime:()=>null};throw Error(name);})});
 const tree=exports.default({postId:'meal',initialComments:[],status:'failed',initialized:false});const cleanups=effects.map(fn=>fn());startCommentRead();await turn();
 assert.equal(reads,1,'comment event starts one read, held in flight');
 const button=find(tree,n=>n.type==='button'&&n.props?.disabled!==undefined&&typeof n.props.onClick==='function');
 assert.ok(button,'failed meal renders Try again');
 await button.props.onClick();await turn();
 assert.equal(last[3],true,'retry shows waiting');
 release();for(let i=0;i<5;i++)await turn();
 for(const fn of cleanups)fn?.();
 return {reads,waiting:last[3],failed:last[4]};
}
test('#686 a retry during an in-flight load is followed by a second read and stays waiting',async()=>{
 const r=await scenario(source);
 assert.equal(r.reads,2,'the in-flight load re-reads after it settles');
 assert.equal(r.failed,false);assert.equal(r.waiting,true);
});
