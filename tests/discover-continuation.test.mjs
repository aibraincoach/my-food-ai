import {sharedNumbersModules} from './fixtures/shared-numbers-modules.mjs';
import * as cancellation from '../src/lib/cancellation.ts';
import * as followNames from '../src/lib/social/follow-name.ts';
import * as followOnboarding from '../src/lib/social/follow-onboarding.ts';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

// Renders DiscoverContinuation with hand-rolled hooks: state persists across
// renders of one mount so a Follow tap can be followed by the next render.
const compile=file=>ts.transpileModule(readFileSync(new URL(file,import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES2022}}).outputText;
const compiled=compile('../src/components/social/DiscoverContinuation.tsx');
const hook=compile('../src/components/social/use-discover-follow.ts');
const PostCard=()=>null,ActionButton=()=>null,UndoToast=()=>null,Icon=()=>null;
function mount(props,fetchImpl=async()=>{throw Error('no fetch expected');}){
 const slots=[];let cursor=0;
 const jsx=(type,props)=>({type,props});
 const react={
  useState(value){const i=cursor++;slots[i]??={value:typeof value==='function'?value():value};return[slots[i].value,next=>{slots[i].value=typeof next==='function'?next(slots[i].value):next;}];},
  useRef(value){const i=cursor++;slots[i]??={current:value};return slots[i];},
  useEffect(){cursor++;},
 };
 const t=namespace=>(key,values)=>`${namespace}.${key}`+(values?.handle?` @${values.handle}`: '');
 const follow={};
 vm.runInNewContext(hook,{exports:follow,fetch:fetchImpl,require(name){
  if(name==='react')return react;
  if(name==='@/lib/cancellation')return cancellation;
  if(name==='@/lib/social/follow-onboarding')return followOnboarding;
  if(name==='@/lib/auth/fetch-as')return{fetchAs:(_person,...request)=>fetchImpl(...request)};if(name==='@/lib/auth/use-drawn-for')return{useDrawnFor:()=>({current:'viewer'})};
  throw Error('Unexpected hook import '+name);
 }});
 const exports={};
 vm.runInNewContext(compiled,{exports,fetch:fetchImpl,IntersectionObserver:class{observe(){}disconnect(){}},require(name){
  if(name==='react')return react;if(name==='react/jsx-runtime')return{jsx,jsxs:jsx,Fragment:'fragment'};
  if(name==='./use-discover-follow')return follow;
  if(name==='@/lib/cancellation')return cancellation;
  if(name==='@/lib/social/follow-name')return followNames;
  if(name==='next-intl')return{useTranslations:t};
  if(name==='./SharedPostCard')return{default:({card,...props})=>PostCard({...props,post:{id:card.id,handle:card.handle}})};if(name==='@/components/UndoToast')return{default:UndoToast};
  if(name==='@/components/ui/ActionButton')return{ActionButton};if(name==='@/components/ui/Icon')return{Icon};
  if(name==='@/lib/social/card')return{socialCardPost:card=>({id:card.id,handle:card.handle})};
  throw Error('Unexpected import '+name);
 }});
 return ()=>{cursor=0;return exports.default(props);};
}
const nodes=tree=>{const out=[];const walk=n=>{if(Array.isArray(n))return n.forEach(walk);if(!n||typeof n!=='object')return;out.push(n);walk(n.props?.children);if(n.props?.headerAction)walk(n.props.headerAction);};walk(tree);return out;};
const text=tree=>{const out=[];const walk=n=>{if(typeof n==='string')out.push(n);else if(Array.isArray(n))n.forEach(walk);else if(n&&typeof n==='object'){walk(n.props?.children);if(n.props?.headerAction)walk(n.props.headerAction);}};walk(tree);return out;};
const card=(id,handle,follow_state='none')=>({id,handle,follow_state,visibility:'everyone'});

test('after followed meals: the caught-up line, then More public meals, each card with Follow', () => {
 const tree=mount({initial:[card('a','sora.eats'),card('b','nina_m','pending')],next:null,caughtUp:true})();
 const words=text(tree);
 for(const key of ['social.caughtUpTitle','social.caughtUpBody','social.morePublicMeals'])assert.ok(words.includes(key),key);
 assert.ok(!words.includes('social.publicMeals'));
 const buttons=nodes(tree).filter(n=>n.type===ActionButton);
 assert.deepEqual(buttons.map(b=>b.props.children),['social.actions.request','social.requested']);
 assert.ok(buttons[0].props['aria-label'].endsWith('@sora.eats'));
 assert.ok(buttons[1].props['aria-label'].endsWith('@nina_m'));
 assert.equal(buttons[1].props.disabled,true,'Requested is not tappable again');
});

test('following nobody: no caught-up line, the Public meals heading and its line', () => {
 const words=text(mount({initial:[card('a','sora.eats')],next:null,caughtUp:false})());
 assert.ok(words.includes('social.publicMeals')&&words.includes('social.publicMealsBody'));
 assert.ok(!words.includes('social.caughtUpTitle'));
});

test('an unknown follow state (failed connections read): only the neutral More public meals heading', () => {
 const words=text(mount({initial:[card('a','sora.eats')],next:null,caughtUp:null})());
 assert.ok(words.includes('social.morePublicMeals'));
 for(const key of ['social.caughtUpTitle','social.publicMeals','social.publicMealsBody'])assert.ok(!words.includes(key),key);
});

test('nothing public, a failed first read, and a page one still to read each show their drawn state', () => {
 assert.ok(text(mount({initial:[],next:null,caughtUp:true})()).includes('feed.publicEmpty'));
 const failed=text(mount({initial:null,next:null,caughtUp:true})());
 assert.ok(failed.includes('feed.moreMealsFailed')&&failed.includes('feed.tryAgain')&&!failed.includes('feed.publicEmpty'));
 const arriving=text(mount({next:null,caughtUp:true})());
 assert.ok(arriving.includes('feed.loadingPage')&&!arriving.includes('feed.publicEmpty'));
});

test('Follow turns to Requested for every card by that person, or back with a written failure', async () => {
 const calls=[];
 const render=mount({initial:[card('a','sora.eats'),card('b','sora.eats')],next:null,caughtUp:true},async(url,init)=>{calls.push([url,JSON.parse(init.body)]);return{ok:true,json:async()=>({result:'pending'})};});
 nodes(render()).find(n=>n.type===ActionButton).props.onClick();
 await new Promise(resolve=>setImmediate(resolve));
 assert.deepEqual(calls,[['/api/social/follow',{action:'request',handle:'sora.eats'}]]);
 assert.deepEqual(nodes(render()).filter(n=>n.type===ActionButton).map(b=>b.props.children),['social.requested','social.requested']);

 const failing=mount({initial:[card('a','sora.eats')],next:null,caughtUp:true},async()=>({ok:false}));
 nodes(failing()).find(n=>n.type===ActionButton).props.onClick();
 await new Promise(resolve=>setImmediate(resolve));
 const after=failing();
 assert.equal(nodes(after).find(n=>n.type===ActionButton).props.children,'social.actions.request');
 const toast=nodes(after).find(n=>n.type===UndoToast);
 assert.equal(toast.props.text,'social.followFailed');assert.equal(toast.props.role,'alert');
});

test('an unexpected follow result is a failure, not Requested', async () => {
 const odd=mount({initial:[card('a','sora.eats')],next:null,caughtUp:true},async()=>({ok:true,json:async()=>({result:'blocked'})}));
 nodes(odd()).find(n=>n.type===ActionButton).props.onClick();
 await new Promise(resolve=>setImmediate(resolve));
 const after=odd();
 assert.equal(nodes(after).find(n=>n.type===ActionButton).props.children,'social.actions.request');
 assert.equal(nodes(after).find(n=>n.type===UndoToast).props.text,'social.followFailed');

});
