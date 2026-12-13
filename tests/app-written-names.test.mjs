import test from 'node:test';
import assert from 'node:assert/strict';
import {nutritionTranslator} from '../src/i18n/nutrition.ts';
import {cardTranslators} from './fixtures/card-translators.mjs';
import {unavailableRef,parseUnavailable,unavailableSentence} from '../src/lib/fdc/unavailable.ts';
import {displayItemName,itemAppName} from '../src/lib/nutrition/app-name.ts';
import {selectedResolution,readResolution,copiedResolution} from '../src/lib/nutrition/resolution.ts';
import {resolvePortionNutrition} from '../src/lib/nutrition/portion.ts';
import {cardDataFromRow,localizeCardData} from '../src/lib/pipeline/card-data.ts';
import {resolveWineNutrition} from '../src/lib/pipeline/wine.ts';
const en=nutritionTranslator('en'),ja=nutritionTranslator('ja');
const person='謎:  ABC cocktail';
const cocktail={name:person+' (unknown cocktail)',source_ref:unavailableRef({code:'unknown_cocktail',detail:person}),resolution:null};
const wine={name:'Wine (label unreadable)',source_ref:unavailableRef({code:'wine_label_unreadable',detail:''}),resolution:null};
const facts={calories:null,protein_g:null,carbs_g:null,fat_g:null,fibre_g:null,sugar_g:null,sodium_mg:null,micronutrients:[]};
test('the existing reason codec preserves a personal name verbatim and never quotes it as model reasoning',()=>{
 assert.equal(cocktail.source_ref,'unavailable:unknown_cocktail:'+person);
 assert.deepEqual(parseUnavailable(cocktail.source_ref),{code:'unknown_cocktail',detail:person});
 assert.equal(displayItemName(cocktail,ja),person+'（不明なカクテル）');
 assert.equal(displayItemName(cocktail,en),person+' (unknown cocktail)');
 assert.equal(displayItemName(wine,ja),'ワイン（ラベル読み取り不可）');
 assert.equal(displayItemName(wine,en),wine.name);
 assert.equal(unavailableSentence(cocktail.name,cocktail.source_ref,ja,'ja',true),person+'（不明なカクテル）の栄養情報は不明です。');
 assert.equal(unavailableSentence(wine.name,wine.source_ref,en,'en',true),'Nutrition unavailable for '+wine.name+'.');
 assert.equal(parseUnavailable('unavailable:invented:x'),null);
});
test('identical literals, unrelated no_match foods and printed names have no inferred app identity',()=>{
 for(const name of[ wine.name,cocktail.name,'Example Estate Réserve 2021','Person typed 食べ物'])for(const source_ref of[null,'unavailable:no_match:No compatible food']){
  const item={name,source_ref,resolution:null};assert.equal(itemAppName(item),null);
  assert.equal(displayItemName(item,en),name);assert.equal(displayItemName(item,ja),name);
 }
});
test('matched wine uses the same resolution reader and copies keep metadata; a rename starts a new identity',()=>{
 const resolution={...selectedResolution(wine.name,'173190'),displayName:{key:'wineLabelUnreadable'}};
 assert.deepEqual(readResolution(resolution).displayName,resolution.displayName);
 assert.deepEqual(copiedResolution(resolution).displayName,resolution.displayName);
 assert.equal(displayItemName({name:wine.name,resolution:copiedResolution(resolution)},ja),'ワイン（ラベル読み取り不可）');
 assert.equal(displayItemName({name:'My typed wine',resolution},ja),'My typed wine');
 assert.equal(selectedResolution('My typed wine','173190').displayName,undefined);
 assert.equal(readResolution({...resolution,displayName:{key:'invented'}}).displayName,undefined);
});
test('actual portion-chain lookup retains unavailable reason without any lookup and stops at a rename',async()=>{
 const original=globalThis.fetch;globalThis.fetch=()=>{throw Error('No network allowed');};
 try{for(const item of[cocktail,wine]){
  const nutrition={...facts,...item,post_item_id:'prior'};
  const admin={from(table){assert.ok(['post_items','item_nutrition'].includes(table));const q={select(){return q;},eq(){return q;},async maybeSingle(){return{data:table==='post_items'?{id:'prior',name:item.name,portion_text:'150 ml',portion_grams:null,supersedes:null}:nutrition,error:null};}};return q;}};
  const result=await resolvePortionNutrition(admin,'p','prior',item.name,null,'300 ml');
  assert.equal(result.source_ref,item.source_ref);assert.equal(result.resolution,null);assert.equal(result.calories,null);
  assert.equal(displayItemName({...result,name:item.name},ja),displayItemName(item,ja));
  assert.equal(await resolvePortionNutrition(admin,'p','prior','A renamed item',null,'300 ml'),null);
 }}finally{globalThis.fetch=original;}
});
test('no-reference wine is marked by its reason while its resolution stays null and no request is made',async()=>{
 const original=globalThis.fetch;globalThis.fetch=()=>{throw Error('No request allowed');};
 try{const label={producer:null,wine_name:null,vintage:null,grape_or_style:null,abv:null,printed_colour:null};
 const result=await resolveWineNutrition({},label,null,new AbortController().signal);
 assert.equal(result.resolution,null);assert.equal(result.scaled.sourceRef,wine.source_ref);assert.equal(result.scaled.calories,null);
 }finally{globalThis.fetch=original;}
});
test('stored cards switch EN / JA / EN without translating personal or printed controls',()=>{
 const items=[cocktail,wine,{name:wine.name,source_ref:'unavailable:no_match:ordinary'},{name:'Domaine Réserve 2021',source_ref:'173190'}].map(i=>({...facts,...i,portion_grams:null}));
 const english=cardDataFromRow({items},'en',cardTranslators('en'));
 const japanese=localizeCardData(english,'ja',cardTranslators('ja'));
 assert.deepEqual(japanese.items.map(i=>i.name),[person+'（不明なカクテル）','ワイン（ラベル読み取り不可）',wine.name,'Domaine Réserve 2021']);
 assert.deepEqual(localizeCardData(japanese,'en',cardTranslators('en')).items.map(i=>i.name),items.map(i=>i.name));
});

test('combined drink headings localize every proven app name beside identical-literal controls',()=>{
 const items=[cocktail,wine,{name:wine.name,source_ref:'unavailable:no_match:ordinary'}].map((item,n)=>({...facts,...item,id:String(n),portion_grams:null}));
 const source={kind:'drink',items};const card=cardDataFromRow(source,'ja',cardTranslators('ja'));
 assert.equal(card.drinkLabel,person+'（不明なカクテル） · ワイン（ラベル読み取り不可） · Wine (label unreadable)');
 assert.equal(localizeCardData(card,'en',cardTranslators('en')).drinkLabel,items.map(i=>i.name).join(' · '));
});

for(const length of [121,160,200])test('unknown cocktail names stay localized through the supported '+length+' character boundary',()=>{
 const name='x'.repeat(length);
 const source_ref=unavailableRef({code:'unknown_cocktail',detail:name});
 const item={name:name+' (unknown cocktail)',source_ref};
 assert.equal(displayItemName(item,en),name+' (unknown cocktail)');
 assert.equal(displayItemName(item,ja),name+'（不明なカクテル）');
});
test('unknown cocktail references cap details and keep intentional spaces on one line',()=>{
 const detail='A  personal\nname\rwith a colon: '+'x'.repeat(250);
 const bounded=detail.replace(/[\r\n]+/g,' ').slice(0,200);
 const source_ref=unavailableRef({code:'unknown_cocktail',detail});
 assert.equal(source_ref,'unavailable:unknown_cocktail:'+bounded);
 assert.equal(displayItemName({name:'raw English',source_ref},ja),bounded+'（不明なカクテル）');
});

test('new plain-name and legacy English-suffix unknown cocktails share existing localized identity',()=>{
 const personal='謎のカクテル',source_ref=unavailableRef({code:'unknown_cocktail',detail:personal});
 for(const name of [personal,personal+' (unknown cocktail)']){
  const item={...facts,name,source_ref,resolution:null,portion_grams:null};
  assert.equal(displayItemName(item,en),personal+' (unknown cocktail)');
  assert.equal(displayItemName(item,ja),personal+'（不明なカクテル）');
  const card=cardDataFromRow({items:[item]},'en',cardTranslators('en'));
  assert.equal(card.items[0].name,personal+' (unknown cocktail)');
  assert.equal(localizeCardData(card,'ja',cardTranslators('ja')).items[0].name,personal+'（不明なカクテル）');
 }
 assert.equal(displayItemName({name:personal+' (unknown cocktail)',source_ref:null},ja),personal+' (unknown cocktail)','typed literals without proven unknown identity remain personal text');
});
