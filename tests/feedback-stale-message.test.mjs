import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import * as feedback from '../src/lib/posts/feedback.ts';
import * as optimistic from '../src/lib/posts/feedback-optimistic.ts';
import * as errors from '../src/lib/posts/feedback-errors.ts';
import {createTapController} from '../src/lib/posts/tap.ts';

const expected={en:'This meal’s numbers just changed. Check the new numbers and vote again.',ja:'この食事の数値が更新されました。新しい数値を確認して、もう一度評価してください。'};
function harness(locale,postId){
 const messages=JSON.parse(readFileSync(new URL(`../messages/${locale}.json`,import.meta.url),'utf8')).postMenu;
 let translate=key=>messages[key],reads=0;
 const window=new EventTarget(),slots=new Map(),effects=[];let current,cursor=0,refreshes=0;
 const router={refresh(){refreshes++;},push(){}};
 const hooks={useState(value){const i=cursor++,slot=current;slot[i]??={value};return[slot[i].value,value=>{slot[i].value=value;}];},useRef(value){const i=cursor++;return current[i]??={current:value};},useSyncExternalStore(_subscribe,read){cursor++;return read();},useEffect:effect,useLayoutEffect:effect};
 function effect(fn,deps){const i=cursor++,slot=current;if(!slot[i]||!deps||deps.some((value,j)=>value!==slot[i].deps[j])){const previous=slot[i];slot[i]={deps};effects.push(()=>{previous?.cleanup?.();slot[i].cleanup=fn();});}}
 const jsx=(type,props)=>({type,props});
 function load(name){const exports={};const imports={react:hooks,'react/jsx-runtime':{jsx,jsxs:jsx},'next/navigation':{useRouter:()=>router},'next-intl':{useTranslations:()=>translate},'@/lib/posts/feedback':feedback,'@/lib/posts/feedback-optimistic':optimistic,'@/lib/posts/feedback-errors':errors,'@/lib/posts/tap':{createTapController},'@/lib/posts/open-post':{openPost(){}},'@/lib/client/tab-return':{onTabReturn:()=>()=>{}},'@/lib/client/feedback-batch':{requestFeedback:async()=>{reads++;return null;}},'@/components/DeferredPrefetchLink':{default:()=>null},'@/components/FirstRunHint':{default:()=>null},'@/components/ui/Icon':{Icon:()=>null}};
  vm.runInNewContext(ts.transpileModule(readFileSync(new URL(`../src/components/${name}.tsx`,import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES2022}}).outputText,{exports,window,CustomEvent,Event,performance:{now:()=>0},setTimeout:()=>1,clearTimeout(){},require:name=>{assert.ok(imports[name],name);return imports[name];}});return exports.default;
 }
 const Thumbs=load('ThumbsFeedback'),DoubleTap=load('DoubleTap');let revision='A';
 function render(onDoubleTap){const props={postId,modelCommentId:revision,fingerprint:revision+'-foods',children:null,onDoubleTap};const trees=[];for(const [name,Component]of [['thumbs',Thumbs],['tap',DoubleTap]]){current=slots.get(name)??[];slots.set(name,current);cursor=0;trees.push(Component(props));}for(const fn of effects.splice(0))fn();return trees;}
 function nodes(node){if(!node)return[];if(Array.isArray(node))return node.flatMap(nodes);if(typeof node!=='object')return[];return[node,...nodes(node.props?.children)];}
 return{window,render,reads:()=>reads,changeLocale(next){const nextMessages=JSON.parse(readFileSync(new URL(`../messages/${next}.json`,import.meta.url),'utf8')).postMenu;translate=key=>nextMessages[key];},refreshes:()=>refreshes,update(){revision='B';},alert:tree=>nodes(tree).find(node=>node.props?.role==='alert')?.props.children,vote(trees,method){if(method==='doubletap'){for(let i=0;i<2;i++){trees[1].props.onPointerDown({isPrimary:true,button:0,clientX:0,clientY:0});trees[1].props.onPointerUp({isPrimary:true,button:0,clientX:0,clientY:0});}}else nodes(trees[0]).filter(node=>node.type==='button')[method==='up'?0:1].props.onClick();}};
}
for(const locale of ['en','ja'])for(const method of ['up','down','doubletap'])test(`${locale} ${method}: changed numbers are visible after A→B without voting on B`,async t=>{
 const h=harness(locale,`${locale}-${method}`),requests=[],events=[];const previous=globalThis.window;globalThis.window=h.window;t.after(()=>{globalThis.window=previous;});
 h.window.addEventListener('post-feedback',event=>events.push(event));let stale=true;
 t.mock.method(globalThis,'fetch',async(_url,init)=>{requests.push(JSON.parse(init.body));return stale?Response.json({revision:{modelCommentId:'B',fingerprint:'B-foods'}},{status:409}):new Response(null,{status:204});});
 let trees=h.render();await new Promise(resolve=>setImmediate(resolve));h.vote(trees,method);await new Promise(resolve=>setImmediate(resolve));
 assert.equal(requests.length,1);assert.equal(requests[0].modelCommentId,'A');assert.equal(events.length,0);assert.equal(h.refreshes(),1);
 h.update();trees=h.render();assert.equal(h.alert(trees[0]),expected[locale],'existing feedback alert survives refresh to B');
 stale=false;h.vote(trees,method);await new Promise(resolve=>setImmediate(resolve));
 assert.equal(requests.length,2,'one new deliberate vote saves once');assert.equal(requests[1].modelCommentId,'B');assert.equal(events.length,1);assert.equal(h.alert(h.render()[0]),undefined);
});

test('stale feedback events use the current locale without another feedback read',async()=>{
 const h=harness('en','locale-switch');h.render();assert.equal(h.reads(),1);
 h.changeLocale('ja');h.render();assert.equal(h.reads(),1,'a translation render does not read again');
 h.window.dispatchEvent(new CustomEvent('feedback-error',{detail:{postId:'locale-switch',stale:true}}));
 assert.equal(h.alert(h.render()[0]),expected.ja,'the existing event handler uses Japanese after a locale change');
 assert.equal(h.reads(),1);
});


test('photo double tap calls its meal action without sending model feedback', async t => {
 const h = harness('en', 'meal-reaction-photo');
 let likes = 0;
 const fetch = t.mock.method(globalThis, 'fetch', async () => new Response(null, {status: 204}));
 h.vote(h.render(() => likes++), 'doubletap');
 await new Promise(resolve => setImmediate(resolve));
 assert.equal(likes, 1);
 assert.equal(fetch.mock.callCount(), 0);
});
