import * as cancellationModule from '../src/lib/cancellation.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import ts from 'typescript';
import {createClient} from '@supabase/supabase-js';
import {createTranslator} from 'next-intl';
import * as socialRead from '../src/lib/social/read.ts';
const compile=file=>ts.transpileModule(readFileSync(new URL(file,import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES2022}}).outputText;
const homeCode=compile('../src/app/(tabs)/page.tsx'),tabsCode=compile('../src/components/social/FeedTabs.tsx');
function fixture(locale,meals,{failed=false,deferred=false,headerAfterRead=false,joined=false,connections=[]}={}){
 const requests=[],recommendations=[],statistics=[],messages=JSON.parse(readFileSync(new URL(`../messages/${locale}.json`,import.meta.url),'utf8'));
 const translator=namespace=>createTranslator({locale,messages,namespace,onError:error=>{throw error;}});
 const jsx=(type,props)=>({type,props:props??{}}),runtime={jsx,jsxs:jsx,Fragment:'Fragment'};
 const cache=fn=>{let called=false,value;return(...args)=>{if(!called){called=true;value=fn(...args);}return value;};};
 let started;const readStarted=new Promise(resolve=>{started=resolve;});
 let release;const pending=deferred?new Promise(resolve=>{release=resolve;}):Promise.resolve();
 const tabs={};vm.runInNewContext(tabsCode,{exports:tabs,require(name){if(name==='@/lib/cancellation')return cancellationModule;if(name==='react/jsx-runtime')return runtime;if(name==='next/link')return{default:'Link'};if(name==='next-intl')return{useTranslations:translator};throw Error(name);}});
 const cards=meals===null?null:Array.from({length:meals},(_,i)=>({id:'meal-'+i,handle:'friend',caption:'Rice',eaten_at:'2026-12-06T12:00:00Z',visibility:'everyone',photos:[],items:[]}));
 const db=createClient('http://127.0.0.1:59183','unit-key',{auth:{autoRefreshToken:false,persistSession:false,detectSessionInUrl:false},global:{fetch:async(input,init)=>{
  const url=new URL(input instanceof Request?input.url:String(input)),method=init?.method??(input instanceof Request?input.method:'GET');
  assert.equal(url.origin,'http://127.0.0.1:59183');
  if(url.pathname==='/rest/v1/rpc/joined_uid')return Response.json(joined?'00000000-0000-4000-8000-000000000001':null);
  if(url.pathname==='/rest/v1/rpc/social_connections')return Response.json(connections);
  assert.equal(url.pathname,'/rest/v1/rpc/read_social_cards');requests.push({url,method,body:JSON.parse(init.body)});started();
  await pending;if(failed)return Response.json({message:'Unavailable'},{status:503});return Response.json(cards);
 }}});
 let code=homeCode;
 if(headerAfterRead){
  const source=readFileSync(new URL('../src/app/(tabs)/page.tsx',import.meta.url),'utf8'),needle='  const {post,view}=await searchParams;';
  assert.ok(source.includes(needle),'red injection must match the actual Home entry');
  // In-memory scratch copy: force the header behind the pending database read.
  code=ts.transpileModule(source.replace(needle,needle+'\n  if(!view)await homeFollowingRead();'),{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES2022}}).outputText;
 }
 const exports={};vm.runInNewContext(code,{exports,Date,Promise,AbortSignal,setTimeout,clearTimeout,console:{info(){}},require(name){if(name==='@/lib/cancellation')return cancellationModule;
  if(name==='react/jsx-runtime')return runtime;if(name==='react')return{cache,Suspense:'Suspense'};
  if(name==='@/lib/brand')return{APP_NAME:'No Excuses Food App'};
  if(name==='@/lib/social/read')return socialRead;
  if(name==='@/lib/social/meal-statistics')return{recordServedMeals:(ids,viewer)=>statistics.push({ids:Array.from(ids),viewer})};
  if(name==='@/lib/social/discover')return{readDiscoverMeals:async(db,before,unfollowed)=>{
   recommendations.push({before,unfollowed});
   return {items:[{id:'public-fixture'}],next:null};
  }};
  if(name==='@/lib/supabase/server')return{createClient:async()=>db};
  if(name==='@/lib/auth/verified-user')return{verifiedUserId:async()=> '00000000-0000-4000-8000-000000000001'};
  if(name==='@/components/social/FeedTabs')return{default:tabs.default};
  if(name==='next-intl/server')return{getTranslations:async namespace=>translator(namespace)};
  if(name==='next/server')return{connection:async()=>{}};
  if(name==='next/headers')return{cookies:async()=>({get:()=>undefined}),headers:async()=>({get:()=>null})};
  if(name==='@/lib/posts/days')return{validZone:()=> 'UTC'};
  if(name==='@/lib/posts/home-today')return{readToday:async()=>null};
  if(name==='@/components/DesktopWorkspace'||name==='@/components/DesktopHomeFrame')return{default:name};
  if(name.startsWith('@/components/')||name==='next/link'){const component=name;return{default:component,BrandMark:component,CachedFeedFallback:component};}
  if(name.startsWith('@/lib/'))return{};
  throw Error(name);
 }});
 return{render:exports.default,tabs:tabs.default,requests,recommendations,statistics,release,readStarted};
}
function find(node,predicate){if(Array.isArray(node)){for(const child of node){const result=find(child,predicate);if(result)return result;}return null;}if(!node?.props)return null;if(predicate(node))return node;return find(node.props.children,predicate);}
async function choose(f,tree){const choice=find(tree,node=>node.type?.name==='HomeDefaultFeed');return choice?choice.type(choice.props):tree;}
const scenarios=[['no follows',0],['pending-only follows',0],['accepted follows without visible meals',0],['accepted follows with visible meals',1]];
// The database supplies these outcomes; do not duplicate its audience/follow rule.
for(const locale of ['en','ja'])for(const [scenario,meals] of scenarios)for(const entry of ['cold open','after Post'])test(`${locale}: ${entry}, ${scenario}`,async()=>{
 const f=fixture(locale,meals),view=entry==='after Post'?'mine':undefined;
 const shell=await f.render({searchParams:Promise.resolve(view?{view}:{})});assert.equal(f.requests.length,0,'header shell must not wait on Following');
 if(!view)assert.equal(find(shell,node=>node.type===f.tabs),null,'no guessed tab before the decision');
 const tree=await choose(f,shell),tab=find(tree,node=>node.type===f.tabs),expected=entry==='after Post'||meals===0?'mine':'following';
 assert.equal(tab.props.view,expected);const following=find(tree,node=>node.type?.name==='HomeFollowing');assert.equal(Boolean(following),expected==='following');
 if(following)await following.type(following.props);
 const selected=find(f.tabs(tab.props),node=>node.type==='Link'&&node.props['aria-current']==='page');assert.equal(selected.props.href,'/?view='+expected);assert.ok(selected.props.children);
 assert.equal(f.requests.length,entry==='after Post'?0:1,'default choice and Following body share one projection');
 for(const request of f.requests){assert.equal(request.method,'POST');assert.equal(request.body.p_limit,21);assert.equal(request.body.p_post_id,null);}
});
for(const locale of ['en','ja'])test(`${locale}: explicit Following stays selectable when empty`,async()=>{
 const f=fixture(locale,0),tree=await f.render({searchParams:Promise.resolve({view:'following'})}),tab=find(tree,node=>node.type===f.tabs);
 assert.equal(tab.props.view,'following');assert.equal(f.requests.length,0);const following=find(tree,node=>node.type?.name==='HomeFollowing');assert.ok(find(tree,node=>node.props&&node.props['data-home-feed']!==undefined),'Following feed must carry the home feed marker so readiness does not refresh it');await following.type(following.props);assert.equal(f.requests.length,1);
 assert.equal(find(f.tabs(tab.props),node=>node.type==='Link'&&node.props.href==='/?view=following').props['aria-current'],'page');
});
for(const failure of ['error','invalid response'])test(`Home keeps own meals available on ${failure}`,async()=>{
 const f=fixture('en',failure==='error'?0:null,{failed:failure==='error'}),shell=await f.render({searchParams:Promise.resolve({})}),tree=await choose(f,shell);
 assert.equal(find(tree,node=>node.type===f.tabs).props.view,'mine');assert.equal(f.requests.length,1);
});
// Component-level proof only. Real Next RSC flush order is checked separately;
// A standalone Fizz harness does not establish Next RSC flush order.
async function assertImmediateChoice(f,timeout=500){
 let timer;
 const delayed=Symbol('entry blocked');
 try{
  const shell=await Promise.race([f.render({searchParams:Promise.resolve({})}),new Promise(resolve=>{timer=setTimeout(()=>resolve(delayed),timeout);})]);
  assert.notEqual(shell,delayed,'Home must return its header and neutral boundary before the social read resolves');
  assert.ok(find(shell,node=>node.type==='header'));
  const boundary=find(shell,node=>node.type==='Suspense'&&node.props.fallback?.type?.name==='FeedChoicePending');
  assert.ok(boundary,'default decision must sit inside the neutral Suspense boundary');
  const neutral=boundary.props.fallback.type(boundary.props.fallback.props);
  assert.ok(find(neutral,node=>node.props['data-feed-choice-pending']!==undefined));
  assert.equal(find(shell,node=>node.type===f.tabs),null,'no selected tab before the decision');
  assert.equal(find(shell,node=>node.props['aria-current']==='page'),null);
  assert.equal(f.requests.length,0,'entry must not issue the social read before the decision child starts');
  let settled=false;const decision=choose(f,shell).then(tree=>{settled=true;return tree;});
  await f.readStarted;assert.equal(settled,false,'decision remains pending while the database is held');
  f.release();const tree=await decision;
  const tab=find(tree,node=>node.type===f.tabs);assert.equal(tab.props.view,'following');
  await find(tree,node=>node.type?.name==='HomeFollowing').type({});
  assert.equal(f.requests.length,1,'choice and body reuse one projection');
 }finally{clearTimeout(timer);f.release();}
}
for(const locale of ['en','ja'])test(`${locale}: Home returns header and neutral boundary before the read`,async()=>{
 await assertImmediateChoice(fixture(locale,1,{deferred:true}));
});
for(const locale of ['en','ja'])test(`${locale}: structural guard rejects a header moved after the await`,async()=>{
 // Establish the positive control first. The injected copy must fail the exact
 // immediate-entry assertion, rather than pass on an arbitrary renderer timeout.
 await assertImmediateChoice(fixture(locale,1,{deferred:true}));
 const f=fixture(locale,1,{deferred:true,headerAfterRead:true});
 await assert.rejects(assertImmediateChoice(f,250),error=>error.code==='ERR_ASSERTION'&&error.message.includes('Home must return its header and neutral boundary before the social read resolves'));
 assert.equal(f.requests.length,1,'red injection must actually reach the pending read');
});


test('joined viewers see public meals at the end of Following, without changing the My meals tab', async()=>{
 const f=fixture('en',1,{joined:true});
 const shell=await f.render({searchParams:Promise.resolve({view:'following'})});
 const following=find(shell,node=>node.type?.name==='HomeFollowing');
 const feed=await following.type(following.props);
 assert.equal(feed.props.initial.length,1);
 assert.equal(feed.props.continuation.props.caughtUp,false);
 assert.equal(feed.props.continuation.props.initial[0].id,'public-fixture');
 assert.deepEqual(f.recommendations,[{before:null,unfollowed:true}]);
 assert.deepEqual(f.statistics,[{ids:['meal-0','public-fixture'],viewer:'00000000-0000-4000-8000-000000000001'}]);
 const mine=await f.render({searchParams:Promise.resolve({view:'mine'})});
 assert.equal(find(mine,node=>node.type?.name==='HomeFollowing'),null);
});
