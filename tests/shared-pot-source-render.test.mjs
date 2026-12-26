import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';
import {sharedNutrition} from '../src/lib/nutrition/hot-pot.ts';
import {renderNutritionTable} from './fixtures/render-nutrition-table.mjs';

for(const locale of ['en','ja']){
 const messages=JSON.parse(fs.readFileSync(new URL('../messages/'+locale+'.json',import.meta.url)));
 for(const kind of ['broth','sauce'])test(locale+' real NutritionTable renders excluded '+kind+' as policy zero without an external citation',()=>{
  for(const source_ref of ['173227','mext:01088',null]){
   const item={id:'shared',name:kind==='broth'?'Broth':'Dipping sauce',portion_grams:100,...sharedNutrition(kind,{source_ref,calories:30,micronutrients:[]})};
   const html=renderNutritionTable(locale,messages,[item]);
   assert.match(html,/<table/);
   assert.equal(html.match(/<div[^>]*data-meal-sources[^>]*>([\s\S]*?)<\/div>/)?.[1],'','policy zero has no source line');
   for(const key of ['sourceUsda','sourceMext','sourceEstimate'])assert.ok(!html.includes(messages.card[key]),key+' must not describe policy zero');
  }
 });
 test(locale+' real NutritionTable still refuses malformed shared-pot markers',()=>{
  for(const source_ref of ['shared-pot:v1:broken','shared-pot:v1:{"kind":"bread","original":null}','shared-pot:v1:{"kind":"broth"}','shared-pot:v1:{"kind":"broth","original":[]}','invented:unknown']){
   assert.throws(()=>renderNutritionTable(locale,messages,[{id:'bad',name:'Broth',micronutrients:[],source_ref}]),/Unknown nutrition source/);
  }
 });
}

// Render the actual shared-items JSX, including its outer condition, through the
// existing React renderer. Other overlay controls do not affect this notice.
const overlay=fs.readFileSync(new URL('../src/components/OutlineOverlay.tsx',import.meta.url),'utf8');
const overlayAst=ts.createSourceFile('OutlineOverlay.tsx',overlay,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);
let notice;
function findNotice(node){
 if(ts.isJsxAttribute(node)&&node.name.getText(overlayAst)==='data-shared-items'){
  let parent=node.parent;
  while(parent&&!ts.isJsxExpression(parent))parent=parent.parent;
  notice=parent?.expression?.getText(overlayAst);
 }
 ts.forEachChild(node,findNotice);
}
findNotice(overlayAst);
assert.ok(notice,'actual shared-items JSX exists');
const noticeSource=`import {useTranslations} from 'next-intl';
import {sharedPotMarker} from '@/lib/nutrition/hot-pot';
export default function SharedNotice({items}){
 const t=useTranslations('post');
 const sharedItems=items;
 return (${notice});
}`;
for(const locale of ['en','ja'])test(locale+' shared detail notice omits empty rows and only separates a present portion',()=>{
 const messages=JSON.parse(fs.readFileSync(new URL('../messages/'+locale+'.json',import.meta.url)));
 assert.equal(renderNutritionTable(locale,messages,[],noticeSource),'');
 for(const portion_text of [null,'','   ','100 ml']){
  const html=renderNutritionTable(locale,messages,[{id:'broth',name:'Broth',portion_text}],noticeSource);
  assert.ok(html.includes('Broth'));assert.ok(!html.includes('sharedNotCounted'));
  assert.equal(html.includes(' · '),Boolean(portion_text?.trim()),'no dangling separator without a portion');
  if(portion_text?.trim())assert.ok(html.includes(portion_text));
 }
 const raw=renderNutritionTable(locale,messages,[{id:'raw',name:'Raw beef',portion_text:'200 g',...sharedNutrition('raw')}],noticeSource);
 assert.ok(raw.includes(messages.post.countedAsCooked),'raw meat beside the cooked meat says why it counts nothing');
 assert.ok(!renderNutritionTable(locale,messages,[{id:'broth',name:'Broth',portion_text:'200 g',...sharedNutrition('broth')}],noticeSource).includes(messages.post.countedAsCooked));
});
