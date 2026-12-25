import {threadVmRequire} from './fixtures/thread-vm-require.mjs';
import {tabReturnModule} from './fixtures/tab-return-module.mjs';
import {englishIntl,englishIntlServer} from './fixtures/english-intl.mjs';
import * as readingFormat from '../src/i18n/format.ts';
import {failureMessageKey} from '../src/lib/worker/failure-message.ts';
import {correctionFeedback} from '../src/lib/posts/correction-feedback.ts';
import {createTranslator} from 'next-intl';
import test from 'node:test';import assert from 'node:assert/strict';import vm from 'node:vm';import ts from 'typescript';import {readFileSync} from 'node:fs';
const turn=()=>new Promise(r=>setImmediate(r));
const compile=s=>ts.transpileModule(s,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText;
const jsx={jsx:(type,props)=>({type,props}),jsxs:(type,props)=>({type,props})};
const source=readFileSync(new URL('../src/components/Thread.tsx',import.meta.url),'utf8');
async function renderFailed(initialized,reason=null,locale='en'){
 const messages=JSON.parse(readFileSync(new URL('../messages/'+locale+'.json',import.meta.url),'utf8'));
 const intl={...englishIntl,useLocale:()=>locale,useTranslations:namespace=>createTranslator({locale,namespace,messages,onError:e=>{throw e}})};
 let release;const gate=new Promise(resolve=>release=resolve);
 const events=new EventTarget(),document=Object.assign(new EventTarget(),{visibilityState:'visible'}),effects=[],state=[];let hook=0;
 const client={from(){const q={select(){return q;},eq(){return q;},maybeSingle:async()=>({data:{status:'failed',analysis_initialized_at:initialized?'done':null,fail_reason:reason},error:null})};return q;},channel(){const c={on(){return c;},subscribe(){return c;}};return c;},removeChannel(){}};
 const exports={};vm.runInNewContext(compile(source),{exports,window:events,document,Event,CustomEvent,Promise,require:threadVmRequire(name=>{
 if(name==='@/lib/client/tab-return')return tabReturnModule(events,document);
 if(name==='next-intl')return intl;if(name==='next-intl/server')return englishIntlServer;if(name==='@/i18n/format')return readingFormat;
 if(name==='react')return{useEffect:fn=>effects.push(fn),useCallback:fn=>fn,useRef:current=>({current}),useState:initial=>{const i=hook++;if(!(i in state))state[i]=initial;return[state[i],v=>state[i]=typeof v==='function'?v(state[i]):v];}};
 if(name==='react/jsx-runtime')return jsx;if(name==='next/navigation')return{useRouter:()=>({refresh(){}})};
 if(name==='@/lib/client/feedback-batch')return{requestFeedback:async()=>null};if(name==='@/lib/supabase/client')return{createClient:()=>client};
 if(name==='@/lib/posts/timeline')return{readPostComments:async()=>{await gate;return[];}};if(name==='@/lib/posts/correction-feedback')return{correctionFeedback};
 if(name==='@/components/DetailSecondary')return{useDetailSecondary:()=>null};
 if(name==='@/components/PostHandle')return{usePostHandle:()=>'owner'};if(name==='@/components/useRemovalMenus')return{useRemovalMenus(){}};
 if(name==='@/components/OwnerMealNotices')return{noticeSecondary:''}; if(name==='@/lib/worker/failure-message')return{failureMessageKey};if(name==='@/lib/posts/delayed-action')return{delayAction(){throw Error('unused');}};
 if(name.startsWith('@/components/'))return{default:()=>null,LocalTime:()=>null};throw Error(name);})});
 const pending=exports.default({postId:'meal',initialComments:[],status:'failed',initialized,failReason:reason});const cleanups=effects.map(fn=>fn());await turn();hook=0;const held=exports.default({postId:'meal',initialComments:[],status:'failed',initialized,failReason:reason});release();for(let i=0;i<4;i++)await turn();hook=0;const tree=exports.default({postId:'meal',initialComments:[],status:'failed',initialized,failReason:reason});for(const fn of cleanups)fn?.();return {pending,held,tree};
}
const nodes=node=>!node||typeof node!=='object'?[]:Array.isArray(node)?node.flatMap(nodes):[node,...nodes(node.props?.children)];
const text=node=>typeof node==='string'?node:typeof node==='number'?String(node):!node?'':Array.isArray(node)?node.map(text).join(''):text(node.props?.children);
test('the thread owns one failure sentence and one Try again for an initial or later failure',async()=>{
 for(const initialized of [false,true]){const {pending,held,tree}=await renderFailed(initialized);assert.equal(pending.props['data-thread-loaded'],true);assert.equal(held.props['data-thread-loaded'],true,'SSR supplied comments/status are already loaded');assert.equal(text(held).includes('Try again'),true);assert.equal(tree.props['data-thread-loaded'],true);const statuses=nodes(tree).filter(n=>n.props?.role==='status'),buttons=nodes(tree).filter(n=>n.type==='button'&&text(n)==='Try again');
 assert.equal(statuses.length,1);assert.equal(buttons.length,1);assert.equal(text(statuses[0]),initialized?'The meal could not be updated.':'This meal could not be analysed. Please try again.');}
});
test('the overlay renders no competing failure sentence or key',()=>{
 const overlay=readFileSync(new URL('../src/components/OutlineOverlay.tsx',import.meta.url),'utf8');assert.doesNotMatch(overlay,/failureMessageKey|nutritionUpdateFailed/);
 for(const locale of ['en','ja']){const messages=JSON.parse(readFileSync(new URL('../messages/'+locale+'.json',import.meta.url),'utf8'));assert.equal(Object.hasOwn(messages.post,'nutritionUpdateFailed'),false);}
});

test('a local correction failure uses the adopted existing capture key in initial and initialized failure views',async()=>{
 for(const locale of ['en','ja'])for(const initialized of [false,true]){
  const {tree}=await renderFailed(initialized,'correction: Correction snapshot could not be saved.',locale),statuses=nodes(tree).filter(n=>n.props?.role==='status');
  assert.equal(statuses.length,1);assert.equal(text(statuses[0]).replaceAll('\u200b',''),locale==='en'?'The correction could not be saved.':'修正内容を保存できませんでした。');
  const messages=JSON.parse(readFileSync(new URL('../messages/'+locale+'.json',import.meta.url),'utf8'));
  assert.equal(nodes(tree).filter(n=>n.type==='button'&&text(n)===messages.post.tryAgain).length,1);
 }
});
