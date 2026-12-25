import {homeVmRequire} from './fixtures/home-vm-require.mjs';
import * as cardMediaModule from '../src/lib/posts/card-media.ts';
import {tabReturnModule,returnToTab} from './fixtures/tab-return-module.mjs';
import * as readingFormat from '../src/i18n/format.ts';
import {servingsMessageValues} from '../src/i18n/servings.ts';
import {englishIntl,englishIntlServer} from './fixtures/english-intl.mjs';
// node --import tsx --test tests/feed-cache-lifecycle.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import ts from 'typescript';
import {retainCompleteItems,hasUnavailableFields,readFeedDiscovery} from '../src/lib/posts/feed.ts';
import {todayFromPage} from '../src/lib/posts/today-view.ts';
import {dayTotalRefreshDates} from '../src/lib/posts/day-total-changes.ts';
import {createDayTotalsRefresh} from '../src/lib/posts/day-totals-refresh.ts';
import {mergeFeedPosts,discoveryLostOverlap} from '../src/lib/posts/feed-order.ts';
import {readFeedCache,writeFeedCache,clearFeedCache} from '../src/lib/posts/feed-cache.ts';
import {uploadTargetsPost} from '../src/lib/posts/upload-target.ts';

const jsx=(type,props)=>({type,props:props??{}});
const turn=()=>new Promise(resolve=>setImmediate(resolve));
const compile=path=>ts.transpileModule(readFileSync(new URL(path,import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES2022}}).outputText;
const meal=(id='meal',calories=100)=>({id,caption:'Rice',status:'ready',created_at:'2026-11-03T00:00:00Z',eaten_at:'2026-11-03T00:00:00Z',photoUrl:null,slides:[],items:[{id:'food',name:'Rice',calories}],analysisFingerprint:`revision-${calories}`});
const nextDay=(day,step)=>{const date=new Date(day+'T12:00:00Z');date.setUTCDate(date.getUTCDate()+step);return date.toISOString().slice(0,10);};
const days={dateInZone:value=>new Date(value).toISOString().slice(0,10),shiftDay:nextDay,validZone:()=> 'UTC',getDayTotals:async()=>[],getEarliestPostDate:async()=>null,getLoggedDates:async()=>[]};

// Render the actual async Home/Suspense children, retaining DOM attributes.
// Only browser leaf components are stubbed; HomeFeed's success/failure policy
// and CachedFeedFallback's real external-store snapshot both execute.
async function serverHome(seedRead){
 const exported={};
 const noop=()=>null;
 const require=homeVmRequire(name=>{if(name==='@/lib/posts/card-media')return cardMediaModule;
  if(name==='next-intl/server')return englishIntlServer;
  if(name==='next-intl')return englishIntl;
  if(name==='@/i18n/format')return readingFormat;
  if(name==='react')return{Suspense:({children})=>children,cache:fn=>fn};
  if(name==='@/lib/posts/feed-photo-url')return{feedPhotoSrcSet:()=>undefined};
    if(name==='react-dom')return{preload(){}};
  if(name==='react/jsx-runtime')return{jsx,jsxs:jsx};
  if(name==='next/server')return{connection:async()=>{}};
  if(name==='next/link')return{default:({children})=>children};
  if(name==='next/headers')return{cookies:async()=>({get:()=>({value:'UTC'})})};
  if(name==='@/lib/auth/verified-user')return{verifiedUserId:async()=> 'owner'};
  if(name==='@/lib/supabase/server')return{createClient:async()=>({auth:{getUser:async()=>({data:{user:{id:'owner'}}})}})};
  if(name==='@/lib/posts/day-totals-refresh')return{createDayTotalsRefresh};
  if(name==='@/lib/posts/day-total-changes')return{dayTotalRefreshDates};
   if(name==='@/lib/posts/feed')return{getFeed:seedRead};
  if(name==='@/lib/posts/days')return days;
  if(name==='@/lib/posts/today-view')return{todayFromPage};
  if(name==='@/lib/posts/home-today')return{homeToday:async()=>null,readToday:async()=>null};
  if(name==='@/lib/nutrition/totals')return{sumNutrition:()=>({})};
  if(name==='@/components/DesktopWorkspace'||name==='@/components/DesktopHomeFrame')return{default:({children})=>children};
  if(name==='@/components/Feed')return{default:noop,CachedFeedFallback:noop};
  if(name.startsWith('@/components/'))return{default:noop};
  throw Error('Unexpected page dependency '+name);
 });
 vm.runInNewContext(compile('../src/app/(tabs)/page.tsx'),{exports:exported,require,AbortSignal,Date,setTimeout,clearTimeout});
 async function render(node){
  if(Array.isArray(node))return Promise.all(node.map(render));
  if(!node||typeof node!=='object')return node;
  if(typeof node.type==='function')return render(await node.type(node.props));
  return{...node,props:{...node.props,children:await render(node.props.children)}};
 }
 return render(await exported.default({searchParams:Promise.resolve({view:'mine'})}));
}
function attribute(tree,name){
 if(Array.isArray(tree))return tree.some(node=>attribute(node,name));
 if(!tree||typeof tree!=='object')return false;
 const value=tree.props?.[name];
 return (value!==undefined&&value!==false)||attribute(tree.props?.children,name);
}
function fallbackFor(tree){
 const exported={};
 vm.runInNewContext(compile('../src/components/Feed.tsx'),{exports:exported,document:{querySelector(selector){return selector.split(',').some(part=>{const name=/^\[([^\]]+)\]$/.exec(part.trim())?.[1];return name&&attribute(tree,name);})?{}:null;}},require:homeVmRequire((name)=>{if(name==='@/lib/posts/card-media')return cardMediaModule;
 if(name==='next-intl')return englishIntl;
 if(name==='next-intl/server')return englishIntlServer;
 if(name==='@/i18n/format')return readingFormat;
 if(name==='@/i18n/servings')return {servingsMessageValues};

  if(name==='react')return{useSyncExternalStore:(_subscribe,snapshot)=>snapshot()};
  if(name==='react/jsx-runtime')return{jsx,jsxs:jsx};
  if(name==='@/lib/posts/day-totals-refresh')return{createDayTotalsRefresh};
  if(name==='@/lib/posts/day-total-changes')return{dayTotalRefreshDates};
   if(name==='@/lib/posts/feed')return{retainCompleteItems,hasUnavailableFields,readFeedDiscovery};
  return{};
 })});
 return exported.CachedFeedFallback();
}

test('a failed server seed does not retire the independently hydrated cached feed',async()=>{
 const tree=await serverHome(async()=>{throw Error('temporary feed failure');});
 const fallback=fallbackFor(tree);
 assert.ok(fallback,'the cached feed boundary must remain mounted when the server read failed');
 assert.equal(fallback.props.fallbackOnly,true);
});
test('an authoritative empty server feed retires an obsolete cached snapshot',async()=>{
 const tree=await serverHome(async()=>({posts:[],days:[],nextCursor:null}));
 assert.equal(fallbackFor(tree),null,'a genuinely empty current feed must replace the old cached meals');
});

async function mountedFeed(initialPosts,{cachedPosts,failPage=false,initialPage,initialUserId,sessionUserId="owner",hookCachedPosts=null,freshPage=null}={}){
 const listeners=new Map(),effects=[],states=[];const storage=new Map();
 const priorStorage=Object.getOwnPropertyDescriptor(globalThis,'localStorage'),priorWindow=Object.getOwnPropertyDescriptor(globalThis,'window');
 const events=new EventTarget();
 Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{get length(){return storage.size;},key:index=>[...storage.keys()][index]??null,getItem:key=>storage.get(key)??null,setItem:(key,value)=>storage.set(key,value),removeItem:key=>storage.delete(key)}});
 Object.defineProperty(globalThis,'window',{configurable:true,value:events});
 clearFeedCache();
 if(cachedPosts)writeFeedCache(sessionUserId,{posts:cachedPosts,savedAt:Date.now()});
 let current=initialPosts[0],now=100000,nextTimer=0,channelStatus,discoveryReads=0,failDiscovery=false,hookIndex=0;const hookStates=[],timers=new Map();
 const FakeDate=class extends Date{constructor(value){super(value??now);}static now(){return now;}};
 const hookOwner=initialUserId??sessionUserId;
 const pageReads=[],cardReads=[];let discovered=[];
 const cache={userId:hookOwner,cached:hookCachedPosts,save:posts=>writeFeedCache(hookOwner,{posts,savedAt:Date.now()})};
 const subscriptions=[];const channel={on(_type,filter){subscriptions.push(filter);return this;},subscribe(fn){channelStatus=fn;return this;}};
 const document=Object.assign(new EventTarget(),{hidden:false,visibilityState:'visible'});
 const window={addEventListener:(type,fn)=>listeners.set(type,fn),removeEventListener:type=>listeners.delete(type),dispatchEvent(){}};
 const exported={};
 vm.runInNewContext(compile('../src/components/Feed.tsx'),{exports:exported,URLSearchParams,AbortSignal,Date:FakeDate,
  fetch:async url=>{pageReads.push(url);if(failPage)throw Error('temporary server failure');return{ok:true,status:200,json:async()=>freshPage?freshPage():({posts:initialPosts,days:[],nextCursor:null})};},
  document,
  window,
  CustomEvent:class{constructor(type,init){this.type=type;this.detail=init?.detail;}},setInterval:()=>1,clearInterval(){},setTimeout:(fn,ms=0)=>{timers.set(++nextTimer,{fn,at:now+ms});return nextTimer;},clearTimeout:id=>timers.delete(id),
  require:homeVmRequire((name)=>{if(name==='@/lib/posts/card-media')return cardMediaModule;
 if(name==='@/lib/client/tab-return')return tabReturnModule(window,document);
 if(name==='next-intl')return englishIntl;
 if(name==='next-intl/server')return englishIntlServer;
 if(name==='@/i18n/format')return readingFormat;
 if(name==='@/i18n/servings')return {servingsMessageValues};

   if(name==='react')return{useEffect:fn=>effects.push(fn),useRef:value=>({current:value}),useState:initial=>{const index=hookIndex++;if(!(index in hookStates))hookStates[index]=initial;return[hookStates[index],next=>{hookStates[index]=typeof next==='function'?next(hookStates[index]):next;states.push(hookStates[index]);}];}};
   if(name==='react/jsx-runtime')return{jsx,jsxs:jsx};
   if(name==='next/navigation')return{useRouter:()=>({replace(){}})};
   if(name==='@/lib/supabase/client')return{createClient:()=>({auth:{getSession:async()=>({data:{session:{user:{id:sessionUserId}}}})},channel:()=>channel,removeChannel(){},from(){return{select(){return this},is(){return this},eq(){return this},neq(){return this},or(){return this},order(){return this},limit(){return this},async abortSignal(){discoveryReads++;return{data:failDiscovery?null:discovered,error:failDiscovery?{message:"offline"}:null}}};}})};
   if(name==='@/lib/posts/day-totals-refresh')return{createDayTotalsRefresh};
  if(name==='@/lib/posts/day-total-changes')return{dayTotalRefreshDates};
   if(name==='@/lib/posts/feed')return{FEED_PAGE_SIZE:20,retainCompleteItems,hasUnavailableFields,readFeedDiscovery,getPostCard:async(_db,id)=>{cardReads.push(id);if(current instanceof Error)throw current;return current;}};
   if(name==='@/lib/posts/feed-order')return{mergeFeedPosts,discoveryLostOverlap};
   if(name==='@/lib/posts/feed-cache')return{readFeedCache,writeFeedCache,clearFeedCache};
   if(name==='@/lib/posts/feed-cache-mutations')return{claimFeedCacheEvents:()=>()=>{}};
   if(name==='@/lib/posts/days')return days;
   if(name==='@/components/LocalTime')return{useDeviceTimeZone:()=>''};
   if(name==='@/components/useCachedFeed')return{useCachedFeed:()=>cache};
   if(name==='@/components/useUploads')return{useUploads:()=>[]};
   if(name==='@/lib/posts/upload-manager')return{uploadManager:{list:()=>[]}};
   if(name==='@/lib/posts/upload-target')return{uploadTargetsPost};
   if(name==='@/lib/theme/tokens')return{tokens:{spacing:{'sheet-bottom':1}}};
   if(name==='./FeedConnectionNotice')return{default:()=>null};
   if(name.startsWith('@/components/'))return{default:()=>null};
   throw Error('Unexpected feed dependency '+name);
  })});
 const tree=exported.default({initialPage,initialUserId,initialZone:Intl.DateTimeFormat().resolvedOptions().timeZone});const cleanups=effects.map(fn=>fn());await turn();await turn();
 return{tree,render(){hookIndex=0;return exported.default({initialPage,initialUserId,initialZone:Intl.DateTimeFormat().resolvedOptions().timeZone});},discoveryReads:()=>discoveryReads,failDiscovery:value=>{failDiscovery=value;},async channelStatus(status){channelStatus(status);await turn();await turn();},async advance(ms){for(let elapsed=0;elapsed<ms;elapsed+=1000){now+=Math.min(1000,ms-elapsed);for(const[id,timer]of[...timers])if(timer.at<=now){timers.delete(id);timer.fn();}await turn();}},subscriptions,cardReads,async discover(rows){discovered=rows;returnToTab(document);await turn();await turn();},setCard(value){current=value;},fire(type){listeners.get(type)();},emit(type,id,extra={}){assert.ok(listeners.has(type),'real feed listener must be mounted');listeners.get(type)({detail:{id,...extra}});},pageReads,snapshotFor:id=>readFeedCache(id)?.posts,snapshot:()=>readFeedCache(sessionUserId)?.posts,readyState:()=>states.findLast(state=>state?.kind==='ready'),cleanup(){for(const cleanup of cleanups)cleanup?.();clearFeedCache();if(priorStorage)Object.defineProperty(globalThis,'localStorage',priorStorage);else delete globalThis.localStorage;if(priorWindow)Object.defineProperty(globalThis,'window',priorWindow);else delete globalThis.window;}};
}

test('deleting a cached meal persists its removal and a failed delete can restore it',async()=>{
 const first=meal(),other=meal('other',200);const app=await mountedFeed([first,other]);
 try{
  assert.equal(app.snapshot().length,2);
  app.emit('post-deleted',first.id);await turn();
  assert.deepEqual(app.snapshot().map(post=>post.id),['other'],'reopening must not resurrect a successfully removed cached meal');
  app.emit('post-restore',first.id,{post:first});await turn();
  assert.equal(app.snapshot().length,2,'rolling back a failed delete must repair the persisted snapshot too');
 }finally{app.cleanup();}
});
test('accepted corrections invalidate stale cached nutrition and persist the later ready revision',async()=>{
 const first=meal();const app=await mountedFeed([first]);
 try{
  assert.equal(app.snapshot()[0].items[0].calories,100);
  app.setCard({...first,status:'processing',items:[],analysisFingerprint:null});app.emit('post-updated',first.id);await turn();await turn();
  assert.equal(app.snapshot()[0].status,'processing');
  assert.equal(app.snapshot()[0].items.length,0,'a reopen during correction cannot show the old estimate as current');
  app.setCard(meal(first.id,300));app.emit('post-ready',first.id);await turn();await turn();
  assert.equal(app.snapshot()[0].status,'ready');assert.equal(app.snapshot()[0].items[0].calories,300);
 }finally{app.cleanup();}
});

test('the unseeded main feed keeps the owner cache when fresh loading fails',async()=>{
 const prior=meal('cached-meal',150);const app=await mountedFeed([],{cachedPosts:[prior],failPage:true});
 try{
  assert.equal(app.readyState()?.posts[0]?.id,prior.id,'a missed hook notification cannot strand the main feed after the server boundary retires');
  assert.equal(app.snapshot()[0].items[0].calories,150,'failed revalidation must leave the valid saved snapshot intact');
 }finally{app.cleanup();}
});


test('matching browser and SSR owners reuse the server page without another first-page read',async()=>{
 const server=meal('owner-a-server');
 const app=await mountedFeed([meal('unexpected-http-page')],{initialUserId:'owner-a',sessionUserId:'owner-a',initialPage:{posts:[server],days:[],nextCursor:null}});
 try{
  assert.equal(app.pageReads.length,0);
  assert.equal(app.readyState().posts[0].id,server.id);
  assert.equal(app.snapshotFor('owner-a')[0].id,server.id);
 }finally{app.cleanup();}
});

test('an SSR owner mismatch clears foreign posts and totals and ignores the old hook cache',async()=>{
 const server=meal('owner-a-server'),browser=meal('owner-b-http'),foreignCache=meal('owner-a-cache');
 const app=await mountedFeed([browser],{initialUserId:'owner-a',sessionUserId:'owner-b',initialPage:{posts:[server],days:[{day:'2026-11-03',kcal:9999}],nextCursor:'owner-a-cursor'},hookCachedPosts:[foreignCache]});
 try{
  assert.equal(app.pageReads.length,1,'the new owner must fetch its own first page');
  assert.equal(app.readyState().posts.length,1);
  assert.equal(app.readyState().posts[0].id,browser.id);
  assert.equal(app.readyState().days.length,0,'SSR totals belong only to their verified owner');
  assert.equal(app.snapshotFor('owner-a'),undefined,'the stale hook cannot save B results into A cache');
  assert.equal(app.snapshotFor('owner-b'),undefined,'the stale hook cannot save A data into B cache before the owner rerenders');
 }finally{app.cleanup();}
});

test('a failed fresh read after an owner mismatch cannot keep foreign SSR or hook-cache meals visible',async()=>{
 const foreign=meal('foreign-owner');
 const app=await mountedFeed([],{failPage:true,initialUserId:'owner-a',sessionUserId:'owner-b',initialPage:{posts:[foreign],days:[],nextCursor:null},hookCachedPosts:[foreign]});
 try{
  assert.equal(app.pageReads.length,1);
  assert.equal(app.readyState(),undefined,'foreign data must not publish as B fallback when the B page fails');
  assert.equal(app.snapshotFor('owner-b'),undefined);
 }finally{app.cleanup();}
});

test('discovery leaves older off-page meals in pagination while finding new back-dated meals',async()=>{
 const seed=meal('seed');
 const app=await mountedFeed([seed],{initialUserId:'owner',initialPage:{posts:[seed],days:[],nextCursor:'older',discoveryIds:['seed','old-off-page']}});
 try{
  await app.discover([{id:'old-off-page',created_at:'2026-11-15T23:59:59Z'}]);assert.deepEqual(app.cardReads,[],'old off-page meals are not rehydrated on Home open');assert.equal(app.pageReads.length,0);
  const backdated={...meal('new'),eaten_at:'2026-10-01T00:00:00Z',created_at:'2026-11-15T23:00:00Z'};app.setCard(backdated);
  await app.discover([{id:'new',created_at:backdated.created_at},{id:'old-off-page',created_at:'2026-11-15T23:59:59Z'}]);assert.deepEqual(app.cardReads,['new'],'new posting is found even when eaten earlier');
 }finally{app.cleanup();}
});


test('feed insertion subscription uses the authenticated account rather than a stale server seed',async()=>{
 const app=await mountedFeed([meal()],{initialUserId:'stale-owner',sessionUserId:'actual-owner'});
 try{assert.equal(app.subscriptions.length,1);assert.equal(app.subscriptions[0].filter,'user_id=eq.actual-owner');assert.equal(app.subscriptions[0].event,'INSERT');}finally{app.cleanup();}
});

test('a photo after a drink gets the single first-photo priority, matching the fast server copy',async()=>{
 const posts=[{...meal('drink'),photoUrl:'/p/drink_1080.webp',slides:[{url:'/p/drink_1080.webp'}],kind:'drink',drinkSource:'sheet',drink:{source:'sheet'}},{...meal('first-photo'),photoUrl:'/p/first_1080.webp',slides:[{url:'/p/first_1080.webp'}],drink:null},{...meal('second-photo'),photoUrl:'/p/second_1080.webp',slides:[{url:'/p/second_1080.webp'}],drink:null}];
 const app=await mountedFeed(posts,{initialPage:{posts,days:[],nextCursor:null},initialUserId:'owner'});
 try{
  const cards=new Map();const visit=node=>{
   if(Array.isArray(node)){node.forEach(visit);return;}if(!node||typeof node!=='object')return;
   if(node.props?.renderCard)visit(node.props.renderCard(node.props.initial));
   if(node.props?.post&&Object.hasOwn(node.props,'priority'))cards.set(node.props.post.id,node.props.priority);
   visit(node.props?.children);
  };visit(app.tree);
  assert.deepEqual([...cards],[['drink',false],['first-photo',true],['second-photo',false]]);
 }finally{app.cleanup();}
});


function textOf(node){if(Array.isArray(node))return node.map(textOf).join(' ');if(typeof node==='string')return node;if(!node||typeof node!=='object')return '';return textOf(node.props?.children);}
test('an unsubscribed feed makes zero timed discovery or failed-card retries in ten minutes (#1096)',async()=>{
 const seed=meal();const app=await mountedFeed([seed],{initialUserId:'owner',initialPage:{posts:[seed],days:[],nextCursor:null}});
 try{app.setCard(Error('offline'));app.emit('post-updated',seed.id);await turn();await turn();assert.equal(app.cardReads.length,1);const discoveries=app.discoveryReads();await app.advance(600000);assert.equal(app.cardReads.length,1);assert.equal(app.discoveryReads(),discoveries);assert.match(textOf(app.render()),/More meals could not be loaded/);app.setCard(seed);await app.discover([]);assert.equal(app.cardReads.length,2,'tab return requests one failed-card recovery');}finally{app.cleanup();}
});
test('feed reconnect catch-up is once, skips the first subscribe, rate-limits flaps and exposes a failed read (#1096)',async()=>{
 const seed=meal();const app=await mountedFeed([seed],{initialUserId:'owner',initialPage:{posts:[seed],days:[],nextCursor:null}});
 try{const initial=app.discoveryReads();await app.channelStatus('SUBSCRIBED');assert.equal(app.discoveryReads(),initial);await app.channelStatus('CHANNEL_ERROR');assert.match(textOf(app.render()),/could not reconnect/);await app.channelStatus('SUBSCRIBED');assert.equal(app.discoveryReads(),initial+1);await app.channelStatus('SUBSCRIBED');assert.equal(app.discoveryReads(),initial+1);await app.advance(5000);await app.channelStatus('CHANNEL_ERROR');await app.channelStatus('SUBSCRIBED');assert.equal(app.discoveryReads(),initial+1);await app.advance(25000);app.failDiscovery(true);await app.channelStatus('TIMED_OUT');await app.channelStatus('SUBSCRIBED');assert.equal(app.discoveryReads(),initial+2);assert.match(textOf(app.render()),/could not reconnect/);await app.advance(600000);assert.equal(app.discoveryReads(),initial+2,'a failed catch-up never retries on a timer');}finally{app.cleanup();}
});

test('#1955 a loaded meal deleted elsewhere does not hide the gap below the fresh page',async()=>{
 const at=n=>({...meal('m'+String(n).padStart(2,'0')),eaten_at:new Date(Date.UTC(2026,10,3,0,n)).toISOString()});
 const old=[at(20),...Array.from({length:12},(_,i)=>at(12-i))],fresh=Array.from({length:6},(_,i)=>at(19-i));
 const app=await mountedFeed(old,{initialUserId:'owner',initialPage:{posts:old,days:[],nextCursor:'after-m01'},freshPage:()=>({posts:fresh,days:[],nextCursor:'after-m14'})});
 try{app.fire('feed-revalidate');for(let i=0;i<10;i++)await turn();const ids=app.readyState().posts.map(post=>post.id);assert.ok(ids.includes('m14'));assert.ok(!ids.includes('m12'),'m13 is on the next page, so m12 and older must wait for it');}finally{app.cleanup();}
});

test('#1955 seven new meals above twelve loaded ones leave no hidden gap',async()=>{
 const at=n=>({...meal('m'+String(n).padStart(2,'0')),eaten_at:new Date(Date.UTC(2026,10,3,0,n)).toISOString()});
 const old=Array.from({length:12},(_,i)=>at(12-i)),fresh=Array.from({length:7},(_,i)=>at(19-i));
 const app=await mountedFeed(old,{initialUserId:'owner',initialPage:{posts:old,days:[],nextCursor:'after-m01'},freshPage:()=>({posts:fresh.slice(0,6),days:[],nextCursor:'after-m14'})});
 try{
  app.fire('feed-revalidate');for(let i=0;i<10;i++)await turn();
  const ids=app.readyState().posts.map(post=>post.id);
  assert.ok(ids.includes('m14'),'the fresh page is shown');
  assert.ok(ids.includes('m13')||!ids.includes('m12'),'m13 is on the next page, so m12 and older must wait for it');
 }finally{app.cleanup();}
});
