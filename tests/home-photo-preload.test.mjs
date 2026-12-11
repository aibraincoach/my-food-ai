import * as sharedReturn from '../src/lib/auth/shared-return.ts';
import {homeVmRequire} from './fixtures/home-vm-require.mjs';
import * as cardMediaModule from '../src/lib/posts/card-media.ts';
import {englishIntl,englishIntlServer} from './fixtures/english-intl.mjs';
import * as readingFormat from '../src/i18n/format.ts';
import {verifiedUserCookie} from '../src/lib/auth/verified-cookie.ts';
import {sumNutrition} from '../src/lib/nutrition/totals.ts';
import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import {createElement} from 'react';
import {renderToReadableStream} from 'react-dom/server';
import {feedPhotoSrcSet,smallFeedPhotoUrl,firstPhotoSources} from '../src/lib/posts/feed-photo-url.ts';
const owner='11111111-1111-4111-8111-111111111111',post='22222222-2222-4222-8222-222222222222',media='33333333-3333-4333-8333-333333333333';
const compile=source=>ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES2022}}).outputText;

test('middleware makes no photo query or HTTP image preload while preserving auth and cache headers',async()=>{
 const compiled=compile(readFileSync(new URL('../src/middleware.ts',import.meta.url),'utf8'));
 for(const [pathname,user] of [['/',{id:owner}],['/search',{id:owner}],['/days',{id:owner}],['/',null]]){
  const response=new Response(null,{headers:{Link:'</existing>; rel=preconnect'}});let photoReads=0;const privileged={admin:0,audit:0};
  const exports={};
  vm.runInNewContext(compiled,{exports,AbortSignal,console:{info(){}},process:{env:{}},URL,require:homeVmRequire((name)=>{if(name==='@/lib/auth/shared-return')return sharedReturn;if(name==='@/lib/posts/card-media')return cardMediaModule;
 if(name==='next-intl')return englishIntl;
 if(name==='next-intl/server')return englishIntlServer;
 if(name==='@/i18n/format')return readingFormat;

   if(name==='@/lib/supabase/admin')return{createAdminClient:()=>{privileged.admin++;assert.fail('Home middleware must not construct privileged admin');}};
   if(name==='@/lib/admin/page-audit')return{ADMIN_OPEN_HEADER:'x-mfa-admin-open',auditAdminPage:()=>{privileged.audit++;assert.fail('Home middleware must not audit an admin view');}};
   if(name==='@/lib/sharing/link-read')return{readLinkMeal:()=>assert.fail('Home middleware must not read sharing')};
   if(name==='@/lib/sharing/capability')return{LINK_HEADERS:{},shareSecretHash:()=>assert.fail('Home middleware must not hash sharing'),linkFailure:()=>assert.fail('Home middleware must not fail sharing')};
   if(name==='@/i18n/locales')return{isLocale:value=>value==='en'||value==='ja'};
   if(name==='@/lib/auth/verified-cookie')return{verifiedUserCookie};
   if(name==='@/lib/auth/verified-user-header')return{VERIFIED_USER_HEADER:'x-mfa-verified-user'};
   if(name==='@/lib/auth/media-session-epoch')return{mediaSessionEpoch:()=>null};
   if(name==='next/server')return{NextResponse:{redirect:()=>new Response(null,{status:307}),rewrite:target=>{assert.equal(target.pathname,'/welcome');return new Response(null,{headers:{'x-middleware-rewrite':target.toString()}});}}};
   if(name==='@supabase/ssr')return{createServerClient:()=>({auth:{getUser:async()=>({data:{user}}),getSession:async()=>({data:{session:null}}),getClaims:async()=>({data:{claims:user?{sub:user.id}:null}})},from(table){if(table==='profiles')return{select:columns=>{assert.equal(columns,'id,role');return{eq:()=>{const query={abortSignal(signal){assert.ok(signal);return query;},maybeSingle:async()=>({data:{id:user.id,role:'user'},error:null})};return query;}}}};photoReads++;throw Error('No photo read belongs in middleware');}})};
   if(name==='@/lib/auth/person-status')return{personStatusResponse:()=>assert.fail('Home middleware must not render person status')};
   if(name==='@/lib/auth/admin-access')return{};
   if(name==='@/lib/auth/post-access')return{};
   if(name==='@/lib/auth/session-cookies')return{sessionCookieBridge:()=>({response,cookies:{setAll(){}},apply:r=>r,refreshRequestHeaders:()=>{}})};
   throw Error(name);
  })});
  const nextUrl=new URL(`https://app.example${pathname}`);nextUrl.clone=()=>new URL(nextUrl);
  const result=await exports.middleware({url:nextUrl.toString(),nextUrl,headers:new Headers()});
  assert.equal(photoReads,0);assert.deepEqual(privileged,{admin:0,audit:0});
  if(user){assert.equal(result.headers.get('link'),'</existing>; rel=preconnect');if(pathname==='/')assert.equal(result.headers.get('cache-control'),'private, no-store');}
  else{assert.equal(result.status,200);assert.equal(new URL(result.headers.get('x-middleware-rewrite')).pathname,'/welcome');assert.equal(result.headers.get('cache-control'),'private, no-store');}
 }
});

test('Home HTML preload and first image expose the same single 320 candidate without a second base-only hint',async()=>{
 const url=smallFeedPhotoUrl(owner,post,media,'a'.repeat(32)),preloads=[],exports={};
 const source=readFileSync(new URL('../src/app/(tabs)/page.tsx',import.meta.url),'utf8')+'\nexport {HomeFirstPhoto,homeSeed};';
 vm.runInNewContext(compile(source),{exports,Date,Promise,Array,AbortSignal,setTimeout,clearTimeout,require:homeVmRequire((name)=>{if(name==='@/lib/posts/card-media')return cardMediaModule;
 if(name==='next-intl')return englishIntl;
 if(name==='next-intl/server')return englishIntlServer;
 if(name==='@/i18n/format')return readingFormat;

  if(name==='react')return{cache:fn=>fn,Suspense:()=>null};
  if(name==='react-dom')return{preload:(href,options)=>preloads.push({href,...options})};
  if(name==='react/jsx-runtime')return{jsx:(type,props)=>typeof type==='function'?type(props):({type,props}),jsxs:(type,props)=>({type,props})};
  if(name==='@/lib/posts/feed-photo-url')return{feedPhotoSrcSet,firstPhotoSources};
  if(name==='@/components/Carousel')return{FirstPhoto:({url,alt})=>({type:'img',props:{...firstPhotoSources(url),crossOrigin:'anonymous',alt}})};
  if(name==='next/server')return{connection:async()=>{}};
  if(name==='next/headers')return{cookies:async()=>({get:()=>({value:'UTC'})}),headers:async()=>({get:()=>null})};
  if(name==='@/lib/auth/verified-user')return{verifiedUserId:async()=>owner};
  if(name==='@/lib/supabase/server')return{createClient:async()=>({})};
  if(name==='@/lib/posts/days')return{validZone:()=> 'UTC',dateInZone:()=> '2026-11-03',shiftDay:(_,step)=>String(step)};
  if(name==='@/lib/posts/feed')return{getFeed:async()=>{return{posts:[{id:'drink',caption:'Tea',eaten_at:'2026-11-03T11:00:00Z',photoUrl:'/drink.webp',slides:[{url:'/drink.webp'}],kind:'drink',drinkSource:'sheet',drink:{source:'sheet'}},{id:post,caption:'Rice',eaten_at:'2026-11-03T10:00:00Z',photoUrl:url,slides:[{url}],drink:null}],days:[],nextCursor:null};}};
  if(name==='@/lib/posts/home-today')return{readToday:async()=>({view:{date:'2026-11-03',posts:[],totals:{}},total:{day:'2026-11-03',kcal:0,ready:false,missing:[],known:0,posts:[]}})};
  if(name==='next/link'||name.startsWith('@/components/'))return{default:name};
  if(name==='@/lib/posts/today-view')return{};
  if(name==='@/lib/nutrition/totals')return{sumNutrition};
  throw Error(name);
 })});
 const tree=await exports.HomeFirstPhoto();
 function findImage(node){if(Array.isArray(node))return node.map(findImage).find(Boolean);if(node?.type==='img')return node.props;return node?.props?findImage(node.props.children):undefined;}
 const image=findImage(tree);assert.ok(image);
 assert.equal(image.src,firstPhotoSources(url).src);assert.equal(image.srcSet,firstPhotoSources(url).srcSet);
 assert.equal(image.srcSet,undefined,'one fixed first frame does not need responsive hint parsing');
 assert.equal(preloads.length,0,'the server img owns the automatic hint; no Flight preload is re-emitted by the client');
 for(const preload of preloads){assert.equal(preload.href,firstPhotoSources(url).src);assert.equal(preload.imageSrcSet,image.srcSet);assert.equal(preload.crossOrigin,image.crossOrigin);assert.equal(preload.as,'image');}
});


test('React deduplicates the bare first-frame hint and both server images',async()=>{
 const url=firstPhotoSources(smallFeedPhotoUrl(owner,post,media,'a'.repeat(32))).src;let headers;
 function Photo(){return createElement('div',null,...[1,2].map(key=>createElement('img',{key,src:url,crossOrigin:'anonymous',fetchPriority:'high',alt:'Meal'})));}
 const stream=await renderToReadableStream(createElement(Photo),{onHeaders:value=>{headers=value;}}),html=await new Response(stream).text();
 const header=headers.get('link')??'',links=html.match(/<link\b[^>]*rel="preload"[^>]*>/g)??[];
 assert.equal((header.match(/rel=preload/g)??[]).length+links.length,1,'one bare resource hint across streams and images');
 assert.ok((header+links.join('')).includes(url));assert.doesNotMatch(header+html,/image[Ss]rc[Ss]et|image[Ss]izes|src[Ss]et=/);
});

test('card-only and sheet-drink-only pages retain the caption seed without requesting an image',async()=>{
 const source=readFileSync(new URL('../src/app/(tabs)/page.tsx',import.meta.url),'utf8');
 const ast=ts.createSourceFile('page.tsx',source,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);
 const fn=ast.statements.find(node=>ts.isFunctionDeclaration(node)&&node.name?.text==='HomeFirstPhoto');
 for(const row of [
  {id:post,caption:'Card-only caption',eaten_at:'2026-11-03T10:00:00Z',slides:[],photoUrl:null,drink:null},
  {id:post,caption:'Drink-only caption',eaten_at:'2026-11-03T10:00:00Z',slides:[{url:'/drink.webp'}],photoUrl:'/drink.webp',kind:'drink',drinkSource:'sheet',drink:{source:'sheet'}},
 ]){
  const exports={},imageReads=[];
  const jsx=(type,props)=>typeof type==='function'?type(props):({type,props});
  vm.runInNewContext(compile(fn.getText(ast)+'\nexports.render=HomeFirstPhoto;'),{exports,require:()=>({jsx,jsxs:jsx}),connection:async()=>{},homeDeadline:read=>read,homeSeed:async()=>({zone:'UTC',page:{posts:[row]}}),cardMedia:cardMediaModule.cardMedia,getTranslations:async()=>key=>key,dateInZone:()=> '2026-11-03',DayHeader:()=>null,Link:({children})=>children,LiveNutritionCard:props=>({type:'LiveNutritionCard',props}),FirstPhoto:({url})=>{imageReads.push(url);return jsx('img',{src:url});}});
  const tree=await exports.render(),walk=node=>Array.isArray(node)?node.flatMap(walk):node&&typeof node==='object'?[node,...walk(node.props?.children)]:[];
  assert.equal(tree.props['data-fast-feed-seed'],true);
  assert.equal(walk(tree).filter(node=>node.type==='img').length,0);
  assert.deepEqual(imageReads,[],'the seed never requests the drink 320 copy');
  assert.ok(walk(tree).some(node=>node.type==='p'&&node.props.children===row.caption));
 }
});
