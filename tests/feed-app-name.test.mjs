import {failureMessageKey} from '../src/lib/worker/failure-message.ts';
import * as cancellationModule from '../src/lib/cancellation.ts';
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
import * as formats from '../src/i18n/format.ts';
import * as summaries from '../src/lib/posts/summary-line.ts';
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
function cardComponents(locale){
 const messages=JSON.parse(fs.readFileSync(new URL(`../messages/${locale}.json`,import.meta.url),'utf8'));
 const exports={};
 const source=fs.readFileSync('src/components/PostCard.tsx','utf8')+'\nexport {StatusLine};';
 const compile=code=>ts.transpileModule(code,{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX}}).outputText;
 function load(id){if(id==='@/lib/cancellation')return cancellationModule;
  if(id==='@/components/MealWaiting'){const waiting={};vm.runInNewContext(compile(fs.readFileSync('src/components/MealWaiting.tsx','utf8')),{exports:waiting,require:load});return waiting;}
  if(id==='@/components/EstimateFeedbackRow')return {default:()=>null};
  if(id==='react/jsx-runtime')return require(id);
  if(id==='react')return {...React,useState:initial=>[typeof initial==='function'?initial():initial,()=>{}],useEffect:()=>{}};
  if(id==='next-intl')return {useLocale:()=>locale,useTranslations:namespace=>createTranslator({locale,messages,namespace})};
  if(id==='@/i18n/format')return formats;
  if(id==='@/lib/posts/summary-line')return summaries;
  if(id==='@/lib/posts/card-media')return{cardMedia:()=>null,isSheetDrink:()=>false};
  if(id==='@/lib/worker/failure-message')return{failureMessageKey};
  if(id==='@/i18n/failure-messages')return{useFailureMessages:()=>()=>''};
  if(id==='@/components/OwnerMealNotices')return{useRetryMeal:()=>({retrying:false,error:null,retry(){}}),useUpdateFailReason:()=>'',noticeSecondary:'',MealFailed:()=>null,RefusedPhoto:()=>null};
  if(id==='@/components/useDrinkCard')return{useDrinkCard:()=>null};
  if(id==='@/components/PostHandle')return{usePostAuthor:()=>({}),usePostHandle:()=> 'test',AgentAttribution:()=>null};
  if(id==='@/components/LocalTime')return{useLocalTime:()=>'',useLocalDate:()=>'',useDeviceTimeZone:()=>'UTC'};
  if(id==='@/lib/posts/feed')return{hasUnavailableFields:()=>false};
  if(id==='@/components/DeferredPrefetchLink')return{default:props=>React.createElement('a',props,props.children)};
  if(['@/components/LiveNutritionCard','@/components/Avatar','@/components/PostMenu','@/components/PostCaption','@/components/PostActions'].includes(id))return{default:()=>null};
  if(id==='@/lib/pipeline/pending-items')return pending;
  if(id==='@/lib/nutrition/app-name')return names;
  if(id==='@/components/QueueTicker')return {default:()=>null};
  if(id==='@/lib/theme/tokens')return {tokens:{spacing:{tap:44,'table-row':40}}};
  if(id==='@/components/ui/Shimmer')return {Shimmer:()=>null};
  if(id==='@/components/WaitExpectationLines')return {default:()=>null};
  return {};
 }
 vm.runInNewContext(compile(source),{exports,require:load});
 return exports;
}
for(const locale of ['en','ja'])test(locale+' pending feed rows localize only validated descriptors',()=>{
 const Component=cardComponents(locale).StatusLine;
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

for(const reverse of [false,true])test('mixed identical app-written and typed names keep separate identities, order reversed='+reverse,async()=>{
 const app=await project(cases[1]),typed=await project(cases[2]);
 const items=[app.items[0],{...typed.items[0],id:'typed'}];if(reverse)items.reverse();
 const post={...app,items};
 const ja=cardDataFromRow(post,'ja',cardTranslators('ja'));
 assert.deepEqual(ja.items.map(item=>item.name),items.map(item=>item.appName?cases[1].ja:cases[2].name),'each row retains its own identity');
 for(const line of [ja.gap,summaryLine(post,cardTranslators('ja').tn,'ja')]){
  assert.ok(line.includes(cases[1].ja),'app-written gap is Japanese');
  assert.ok(line.includes(cases[2].name),'typed literal gap remains English');
 }
 const en=cardDataFromRow(post,'en',cardTranslators('en'));
 for(const line of [en.gap,summaryLine(post,cardTranslators('en').tn,'en')])assert.equal(line.split(cases[1].name).length-1,1,'same English sentence is deduplicated after localization');
 assert.equal(localizeCardData(ja,'en',cardTranslators('en')).gap,en.gap);
 assert.deepEqual(items.map(item=>item.name),[cases[1].name,cases[2].name],'storage keys stay untouched');
});

for(const locale of ['en','ja'])test(locale+' full feed card localizes multi-drink labels without translating typed controls',async()=>{
 const app=await project(cases[1]),typed=await project(cases[2]);
 const items=[app.items[0],{...typed.items[0],id:'typed'}];
 const post={...app,slides:[],items,itemDrinks:items.map(item=>({post_item_id:item.id,label:item.name,kind:'alcohol',ml:150,alcoholG:null,caffeineMg:0}))};
 const Component=cardComponents(locale).default;
 const html=renderToStaticMarkup(React.createElement(Component,{post}));
 // The real card has both its per-drink rows and its summary; these two anchors
 // are the rows, while the final link is the summary.
 assert.ok(html.includes((locale==='ja'?cases[1].ja:cases[1].name)+' · 150 ml'));
 assert.ok(html.includes(cases[2].name+' · 150 ml'));
});

for(const completeApp of [false,true])for(const reverse of [false,true])test(`same-name measured item gets no other item's gap: completeApp=${completeApp}, reverse=${reverse}`,async()=>{
 const app=await project(cases[1]),typed=await project(cases[2]);
 const measured={calories:100,protein_g:1,carbs_g:2,fat_g:3,fibre_g:1,sugar_g:0,sodium_mg:0};
 const items=[{...app.items[0],...(completeApp?measured:{})},{...typed.items[0],id:'typed',...(!completeApp?measured:{})}];if(reverse)items.reverse();
 const post={...app,items},ja=cardDataFromRow(post,'ja',cardTranslators('ja'));
 const missingName=completeApp?cases[2].name:cases[1].ja,measuredName=completeApp?cases[1].ja:cases[2].name;
 for(const line of [ja.gap,summaryLine(post,cardTranslators('ja').tn,'ja')]){
  assert.ok(line.includes(missingName));
  assert.equal(line.includes(measuredName),false,'complete row must not borrow an unknown row gap');
 }
});

const measuredFacts={calories:100,protein_g:1,carbs_g:2,fat_g:3,fibre_g:1,sugar_g:0,sodium_mg:0};
test('an explicit inherited missing name never borrows the descriptor of a measured namesake',()=>{
 const items=[{name:cases[1].name,appName:cases[1].appName,portion_grams:100,...measuredFacts},{name:'Blend',portion_grams:100,...measuredFacts,missing:{protein_g:[cases[1].name]}}];
 const data=cardDataFromRow({items},'ja',cardTranslators('ja'));
 assert.ok(data.gap.includes(cases[1].name),'unattributed inherited gap stays visible');
 assert.equal(data.gap.includes(cases[1].ja),false,'a measured namesake does not certify the inherited source');
});
test('an explicit missing list replaces implicit own-name attribution and keeps canonical nutrient order',()=>{
 const items=[{name:cases[1].name,appName:cases[1].appName,portion_grams:100,...measuredFacts,protein_g:null,missing:{protein_g:['Other ingredient']}},{name:cases[2].name,appName:null,portion_grams:100,...measuredFacts,protein_g:null,fat_g:null}];
 const data=cardDataFromRow({items},'ja',cardTranslators('ja'));
 assert.ok(data.gap.includes(cases[2].name));assert.ok(data.gap.includes('Other ingredient'));
 assert.equal(data.gap.includes(cases[1].ja),false);
 const reverse=cardDataFromRow({items:[...items].reverse()},'ja',cardTranslators('ja'));
 const byName=rows=>Object.fromEntries(rows.map(row=>[row.name,row.nutrients]));
 assert.deepEqual(byName(reverse.wording.gaps),byName(data.wording.gaps));
});

test('partly attributed gaps retain nutrients contributed by an inherited namesake',()=>{
 const items=[{name:cases[1].name,appName:cases[1].appName,portion_grams:100,...measuredFacts,calories:null},{name:'Blend',portion_grams:100,...measuredFacts,fat_g:null,missing:{fat_g:[cases[1].name]}}];
 const data=cardDataFromRow({items},'ja',cardTranslators('ja'));
 assert.ok(data.gap.includes(cases[1].ja),'own missing calories retain their app identity');
 assert.ok(data.gap.includes(cases[1].name),'inherited fat gap remains visible without an invented identity');
 assert.deepEqual([...new Set(data.wording.gaps.flatMap(gap=>gap.nutrients))].sort(),['calories','fat_g']);
});
