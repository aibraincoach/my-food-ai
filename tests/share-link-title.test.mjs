import {sharedNumbersModules} from './fixtures/shared-numbers-modules.mjs';
import {abortSignals} from '../src/lib/cancellation.ts';
import * as sharedReturn from '../src/lib/auth/shared-return.ts';
import {mealShareTitle} from '../src/lib/sharing/share.ts';
import test from'node:test';import assert from'node:assert/strict';import vm from'node:vm';import{readFileSync}from'node:fs';import ts from'typescript';
const code=ts.transpileModule(readFileSync(new URL('../src/app/s/[secret]/page.tsx',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES2022}}).outputText;
const messages=Object.fromEntries(['en','ja'].map(locale=>[locale,JSON.parse(readFileSync(new URL(`../messages/${locale}.json`,import.meta.url),'utf8'))]));
function fixture(caption,names,{locale='en',showName=false,handle=null,avatarUrl=null,user=null,authError=null,valid=true}={}){const jsx=(type,props)=>({type,props}),exports={},meal={id:'meal',caption,items:names.map(name=>({name})),photos:[],show_name:showName,handle,avatar_url:avatarUrl,eaten_at:'2026-12-06T12:00:00Z'};vm.runInNewContext(code,{exports,Request,AbortSignal,require(name){
 if(name==='@/lib/cancellation')return{abortSignals};
 if(name==='@/lib/supabase/server')return{createClient:async signal=>{assert.ok(signal instanceof AbortSignal);return{auth:{getUser:async()=>({data:{user},error:authError})}}}};
 if(name==='@/lib/social/meal-statistics')return{recordServedMeals:()=>{}};
 if(name==='@/lib/auth/shared-return')return sharedReturn;
 if(name==='@/components/legal/LegalLinks')return{default:'legal-links'};
 if(name==='react')return{cache:fn=>fn,Suspense:'suspense'};
 if(name==='react/jsx-runtime')return{jsx,jsxs:jsx};
 if(name==='next/headers')return{headers:async()=>({get:()=> 'checked'})};
 if(name==='next/server')return{connection:async()=>{}};
 if(name==='next/navigation')return{notFound(){throw Error('not found')}};
 if(name==='next-intl/server')return{getLocale:async()=>locale,getTranslations:async namespace=>(key,values={})=>(messages[locale][namespace]?.[key]??key).replace(/\{(\w+)\}/g,(_,name)=>values[name])};
 if(name==='@/lib/sharing/link-read')return{readLinkMeal:async()=>({status:200,meal})};
 if(name==='@/lib/sharing/capability')return{validShareSecret:()=>valid,shareSecretHash:async()=> 'checked'};
 if(name==='@/lib/sharing/share')return{mealShareTitle};
 if(name==='@/lib/brand')return{APP_NAME:'No Excuses Food App',publicAppUrl:path=>'https://noexcusesfoodapp.tech'+path};
 if(name==='@/components/ResultsCard')return{ResultsCard:'nutrition-card'};
 if(name==='@/lib/pipeline/card-data')return{cardDataFromRow:()=>({})};
 if(sharedNumbersModules[name])return sharedNumbersModules[name];
 throw Error(name);
 }});return exports;}
async function expand(node){if(node==null||typeof node!=='object')return node;if(Array.isArray(node))return Promise.all(node.map(expand));if(typeof node.type==='function')return expand(await node.type(node.props));return{...node,props:{...node.props,children:await expand(node.props?.children)}};}
function nodes(node){if(!node||typeof node!=='object')return[];if(Array.isArray(node))return node.flatMap(nodes);return[node,...nodes(node.props?.children)];}
for(const [caption,names,wanted]of[['',[],'No Excuses Food App'],[' ',['',' '],'No Excuses Food App'],['',['Rice'],'Rice']])test(`redacted caption yields nonempty page and OG title: ${JSON.stringify(names)}`,async()=>{const page=fixture(caption,names),params=Promise.resolve({secret:'testsecret'}),metadata=await page.generateMetadata({params});assert.equal(metadata.title,wanted);assert.equal(metadata.openGraph.title,wanted);assert.equal(metadata.twitter.title,wanted);const tree=await expand(page.default({params}));assert.equal(nodes(tree).find(n=>n.type==='h1').props.children,wanted);});

for(const locale of ['en','ja'])for(const showName of [false,true])test(`shared-link author follows reader language and name visibility: ${locale}, name ${showName?'shown':'hidden'}`,async()=>{
 for(const caption of ['Lunch','Lunch by the river — by'])for(const handle of ['sample_reader','@sample_reader']){
  const avatarUrl='https://example.test/avatar.png',page=fixture(caption,['Rice'],{locale,showName,handle,avatarUrl}),params=Promise.resolve({secret:'testsecret'});
  const metadata=await page.generateMetadata({params}),tree=await expand(page.default({params})),rendered=nodes(tree);
  assert.equal(rendered.find(node=>node.type==='h1').props.children,caption);
  assert.equal(metadata.title,caption);assert.equal(metadata.openGraph.title,caption);assert.equal(metadata.twitter.title,caption);
  const author=rendered.filter(node=>node.type==='a'&&node.props.href.startsWith('/people/')),avatars=rendered.filter(node=>node.type==='img'&&node.props.src===avatarUrl);
  assert.deepEqual(author.map(node=>node.props.children),showName?[locale==='en'?'by '+handle:handle+'さんの食事']:[]);
  assert.equal(avatars.length,showName?1:0);
 }
});

for(const locale of['en','ja'])for(const[user,cta]of[[null,true],[{id:'anonymous',is_anonymous:true},true],[{id:'joined',is_anonymous:false},false]])test(`shared CTA respects joined identity: ${locale}/${user?.id??'signedout'}`,async()=>{
 const tree=nodes(await expand(fixture('Lunch',['Rice'],{locale,showName:true,handle:'reader',user}).default({params:Promise.resolve({secret:'A'.repeat(22)})})));
 assert.equal(tree.some(n=>n.type==='a'&&n.props.href.startsWith('/sign-up?returnTo=')),cta);
 const byline=tree.find(n=>n.type==='a'&&n.props.href==='/people/reader');assert.ok(byline);assert.equal(byline.props.style.color,'inherit');assert.equal(byline.props.style.textDecoration,'none');assert.equal(byline.props.style.font,'inherit');
 assert.equal(tree.some(n=>n.type==='button'),false,'Follow remains on drawn profile, not capability meal');
});
test('hidden author stays unlinked for a joined viewer and auth failure is not treated as signed out',async()=>{
 const tree=nodes(await expand(fixture('Lunch',['Rice'],{user:{id:'joined',is_anonymous:false},showName:false,handle:'hidden'}).default({params:Promise.resolve({secret:'A'.repeat(22)})})));
 assert.equal(tree.some(n=>n.type==='a'&&n.props.href.startsWith('/people/')),false);
 await assert.rejects(expand(fixture('Lunch',[],{authError:{name:'AuthRetryableFetchError'}}).default({params:Promise.resolve({secret:'A'.repeat(22)})})),/Shared viewer unavailable/);
 await assert.rejects(expand(fixture('Lunch',[],{valid:false}).default({params:Promise.resolve({secret:'invalid'})})),/not found/);
});
