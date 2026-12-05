import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import React from 'react';
import {createRequire} from 'node:module';
import {renderToStaticMarkup} from 'react-dom/server';
import {createTranslator} from 'next-intl';
import {createClient} from '@supabase/supabase-js';
import {toFeedPosts} from '../src/lib/posts/feed.ts';
import {cardDataFromRow,localizeCardData} from '../src/lib/pipeline/card-data.ts';
import {ResultsCard} from '../src/components/ResultsCard.tsx';
import {summaryLine} from '../src/lib/posts/summary-line.ts';
import * as names from '../src/lib/nutrition/app-name.ts';
import * as pending from '../src/lib/pipeline/pending-items.ts';
import {cardTranslators} from './fixtures/card-translators.mjs';
const require=createRequire(import.meta.url);
const cases=[
 {name:'Mystery cocktail (unknown cocktail)',ref:'unavailable:unknown_cocktail:Mystery cocktail',appName:{key:'unknownCocktail',name:'Mystery cocktail'},ja:'Mystery cocktail（不明なカクテル）'},
 {name:'Wine (label unreadable)',ref:'unavailable:wine_label_unreadable:',appName:{key:'wineLabelUnreadable'},ja:'ワイン（ラベル読み取り不可）'},
 {name:'Wine (label unreadable)',ref:'user:typed',appName:null,ja:'Wine (label unreadable)'},
 {name:'Christina Dhom Der Riesling',ref:'label',appName:null,ja:'Christina Dhom Der Riesling'},
];
async function project(item){
 const db=createClient('https://fixture.invalid','fixture',{global:{fetch:async input=>{
  const url=new URL(input instanceof Request?input.url:String(input));
  if(url.pathname.endsWith('/rpc/feedback_revisions'))return Response.json([{post_id:'meal',revision:{fingerprint:'same',modelCommentId:'comment'}}]);
  if(url.pathname.endsWith('/current_post_items'))return Response.json([{id:'item',post_id:'meal',name:item.name,portion_grams:null,portion_text:null,item_nutrition:{source_ref:item.ref,resolution:null,micronutrients:[],calories:null,protein_g:null,carbs_g:null,fat_g:null}}]);
  return Response.json([]);
 }}});
 return (await toFeedPosts(db,[{id:'meal',user_id:'owner',status:'ready',caption:'',created_at:'2026-12-05',eaten_at:'2026-12-05'}]))[0];
}
for(const locale of ['en','ja'])for(const row of cases)test(`${locale} real feed projection renders card rows and gap names: ${row.ref}`,async()=>{
 const post=await project(row),translators=cardTranslators(locale),expected=locale==='ja'?row.ja:row.name;
 const data=cardDataFromRow(post,locale,translators);
 const html=renderToStaticMarkup(React.createElement(ResultsCard,{...translators,locale,data}));
 assert.ok(html.includes(expected),'actual card row uses the reader language');
 assert.ok(data.gap.includes(expected),'card gap uses the display name');
 assert.ok(summaryLine(post,translators.tn,locale).includes(expected),'feed summary gap uses the display name');
 assert.deepEqual(post.items[0].appName,row.appName);
 assert.equal(Object.hasOwn(post.items[0],'source_ref'),false);
 assert.equal(Object.hasOwn(post.items[0],'resolution'),false);
 assert.equal(post.items[0].name,row.name,'stored names are never rewritten');
 assert.equal(localizeCardData(data,'en',cardTranslators('en')).items[0].name,row.name);
});
// Execute the real pending-row component; hooks/data surfaces are the only seams.
function statusComponent(locale){
 const messages=JSON.parse(fs.readFileSync(new URL(`../messages/${locale}.json`,import.meta.url),'utf8'));
 const exports={};
 const source=fs.readFileSync('src/components/PostCard.tsx','utf8')+'\nexport {StatusLine};';
 vm.runInNewContext(ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX}}).outputText,{exports,require(id){
  if(id==='react/jsx-runtime')return require(id);
  if(id==='react')return {...React,useState:initial=>[typeof initial==='function'?initial():initial,()=>{}],useEffect:()=>{}};
  if(id==='next-intl')return {useLocale:()=>locale,useTranslations:namespace=>createTranslator({locale,messages,namespace})};
  if(id==='@/lib/pipeline/pending-items')return pending;
  if(id==='@/lib/nutrition/app-name')return names;
  if(id==='@/components/QueueTicker')return {currentTraffic:()=> 'low'};
  if(id==='@/lib/theme/tokens')return {tokens:{spacing:{tap:44,'table-row':40}}};
  if(id==='@/components/ui/Shimmer')return {Shimmer:()=>null};
  return {};
 }});
 return exports.StatusLine;
}
for(const locale of ['en','ja'])test(locale+' pending feed rows localize only validated descriptors',()=>{
 const Component=statusComponent(locale);
 for(const row of cases){
  const html=renderToStaticMarkup(React.createElement(Component,{post:{id:'meal',status:'processing',items:[],pendingItems:[{name:row.name,kcal:null,appName:row.appName}]}}));
  assert.ok(html.includes(locale==='ja'?row.ja:row.name));
 }
 assert.equal(pending.readPendingItems([{name:'Raw typed name',appName:{key:'invented'},kcal:null}])[0].appName,undefined);
});

test('both progress writers persist the same validated structured names, not typed literals',async()=>{
 for(const row of cases){
  const item={name:row.name,...(row.ref==='unavailable:wine_label_unreadable:'?{wine:{producer:null,wine_name:null,vintage:null,grape_or_style:null,abv:null,printed_colour:null}}:{})};
  const named={regions:[],captionOnly:[item],...(row.ref.startsWith('unavailable:unknown_cocktail')?{cocktail:{kind:'unknown',name:'Mystery cocktail'}}:{})};
  let saved;await pending.writePendingNames({rpc:async(_name,args)=>{saved=args.p_names;return{error:null};}},'meal',pending.pendingNames(named),'job');
  assert.deepEqual(saved,[{name:row.name,...(row.appName?{appName:row.appName}:{}),kcal:null}]);
  assert.deepEqual(pending.readPendingItems(saved),saved);
 }
 for(const file of ['analyze','persist'])assert.match(fs.readFileSync(`src/lib/pipeline/${file}.ts`,'utf8'),/writePendingNames\([^;]*pendingNames\(named\)/);
});
