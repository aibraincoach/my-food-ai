import * as sharedReturn from '../src/lib/auth/shared-return.ts';
import {abortSignals} from '../src/lib/cancellation.ts';
import test from 'node:test';import assert from 'node:assert/strict';import vm from 'node:vm';import ts from 'typescript';import{readFileSync}from'node:fs';
const text=readFileSync(new URL('../src/app/social/[id]/page.tsx',import.meta.url),'utf8'),post='14660000-0000-4000-8000-000000000003';
function fixture({hidden=false,user=null}={}){
 const calls={connection:0,clients:0,publicReads:0,auth:0,served:[]};let requestTime=false;
 const card={id:post,caption:'Synthetic public meal',items:[{name:'Rice'}],photos:[{url:'/p/synthetic_1080.webp'}],share_code:'AbCd2345',eaten_at:'2026-12-06T12:00:00Z'};
 const jsx=(type,props)=>({type,props:props??{}}),exports={},notFound=()=>{throw Error('Not found');};
 const deps={'@/components/social/ExampleMeal':{default:()=>{throw Error('Ordinary metadata fixture reached example renderer');}},'@/lib/auth/shared-return':sharedReturn,'@/components/legal/LegalLinks':{default:'legal-links'},'@/lib/cancellation':{abortSignals},react:{Suspense:'Suspense',cache:fn=>{const memo=new Map();return value=>{if(!memo.has(value))memo.set(value,fn(value));return memo.get(value);};}},'react/jsx-runtime':{jsx,jsxs:jsx,Fragment:'Fragment'},'next/server':{connection:async()=>{calls.connection++;await Promise.resolve();requestTime=true;}},'next/navigation':{notFound},'next-intl/server':{getTranslations:async()=>key=>key},'next/link':{default:'Link'},'@/lib/supabase/server':{createClient:async()=>{assert.equal(requestTime,true,'metadata client constructed before request-time boundary');calls.clients++;return{auth:{getUser:async()=>{calls.auth++;return{data:{user}};}}};}},'@/lib/posts/items':{isUuid:id=>id===post},'@/lib/social/read':{readSocialCards:()=>{throw Error('Anonymous page used signed-in read');}},'@/lib/social/public-read':{readPublicMeals:async()=>{calls.publicReads++;return hidden?[]:[card];}},'@/lib/social/card':{socialCardPost:value=>value},'@/lib/brand':{APP_NAME:'No Excuses Food App',publicAppUrl:path=>'https://noexcusesfoodapp.tech'+path},'@/components/PostCard':{default:'PostCard'},'@/components/LiveNutritionCard':{default:'NutritionCard'},'@/components/i18n/CaptureMessages':{default:'CaptureMessages'},'@/app/(tabs)/layout':{default:'TabsLayout'}};
 deps['@/lib/social/meal-statistics']={recordServedMeals:(ids,viewer)=>calls.served.push({ids:Array.from(ids),viewer})};
 for(const name of ['MealReplies','MealReactions'])deps['@/components/social/'+name]={default:name};
 vm.runInNewContext(ts.transpileModule(text,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText,{exports,AbortSignal,require(name){assert.ok(name in deps,name);return deps[name];}});return{api:exports,calls};
}
async function expand(node){if(node==null||typeof node!=='object')return node;if(Array.isArray(node))return Promise.all(node.map(expand));if(typeof node.type==='function')return expand(await node.type(node.props));return{...node,props:{...node.props,children:await expand(node.props.children)}};}
test('public metadata establishes request-time before constructing the cookie-backed client',async()=>{const h=fixture();const m=await h.api.generateMetadata({params:Promise.resolve({id:post})});assert.ok(h.calls.connection>0);assert.equal(h.calls.clients,1);assert.equal(h.calls.publicReads,1);assert.equal(m.title,'Synthetic public meal');assert.equal(m.openGraph.images[0].url,'https://noexcusesfoodapp.tech/p/synthetic_1200.webp');assert.equal(m.alternates.canonical,'https://noexcusesfoodapp.tech/m/AbCd2345');});
test('metadata and anonymous body reuse one cached projection in a render scope',async()=>{const h=fixture(),params=Promise.resolve({id:post});await h.api.generateMetadata({params});assert.deepEqual(h.calls.served,[]);await expand(h.api.default({params}));assert.equal(h.calls.publicReads,1);assert.equal(h.calls.auth,1);assert.deepEqual(h.calls.served,[{ids:[post],viewer:null}]);});
test('hidden metadata has no meal OG data and hidden body stays not-found',async()=>{const h=fixture({hidden:true}),params=Promise.resolve({id:post}),m=await h.api.generateMetadata({params});assert.equal(m.openGraph,null);assert.equal(m.twitter,null);assert.equal(m.title,'No Excuses Food App');await assert.rejects(expand(h.api.default({params})),/Not found/);assert.equal(h.calls.publicReads,1);assert.deepEqual(h.calls.served,[]);});

test('a first-meal guest keeps the tabbed shared-meal layout without joined engagement',async()=>{
 const h=fixture({user:{id:post,is_anonymous:true}});
 const rendered=await expand(h.api.default({params:Promise.resolve({id:post})}));
 function find(node,type){
  if(Array.isArray(node))return node.map(child=>find(child,type)).find(Boolean);
  if(node?.type===type)return node;
  return node?.props?find(node.props.children,type):undefined;
 }
 assert.ok(find(rendered,'TabsLayout'));
 assert.equal(find(rendered,'MealReplies').props.signedIn,false);
 assert.equal(find(rendered,'MealReactions').props.signedIn,false);
});
