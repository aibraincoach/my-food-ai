import * as refs from '../src/lib/foods/refs.ts';
import {threadVmRequire} from './fixtures/thread-vm-require.mjs';
import {cardTranslators} from './fixtures/card-translators.mjs';
import ts from 'typescript';import vm from 'node:vm';
import * as formats from '../src/i18n/format.ts';
import * as totals from '../src/lib/nutrition/totals.ts';
import * as glyphs from '../src/lib/intake/drink-glyph.ts';
import * as alcohol from '../src/lib/intake/alcohol.ts';
import test from 'node:test';import assert from 'node:assert/strict';import{readFileSync}from'node:fs';
import{cardDataFromRow,localizeCardData}from'../src/lib/pipeline/card-data.ts';
const fixture=JSON.parse(readFileSync(new URL('./fixtures/english-card-sentences.json',import.meta.url),'utf8'));
for(const row of fixture.cases)test('English card sentences unchanged: '+row.name,()=>{
 const current=cardDataFromRow(row.source,'en',cardTranslators('en'));const {wording,...presentation}=current;
 assert.deepEqual(JSON.parse(JSON.stringify(presentation)),row.expected);
 assert.deepEqual(localizeCardData(current,'en',cardTranslators('en')),current,'re-localizing structured presentation is stable');
 assert.ok(wording);
});

for(const locale of ['en','ja'])test(locale+' water and meal-drink numbers keep their precision and grouping',()=>{
 const source=structuredClone(fixture.cases[0].source);source.foodWaterMl=1234.5;source.dayHydration.totalMl=2345.67;source.itemDrinks[0].ml=1234.5;
 const result=cardDataFromRow(source,locale,cardTranslators(locale));
 assert.ok(result.waterLine.includes('1,235'));assert.ok(result.waterLine.includes('2,345.67'));assert.ok(result.mealDrinkLine.includes('1,235 ml'));
});

// EN and JA happen to format these numbers identically. Observe the boundary
// argument so a hard-coded English locale cannot pass by output coincidence.
test('Japanese water and meal-drink formatting forwards the viewer locale',()=>{
 const calls=[],exports={};
 const imports={'@/lib/foods/refs':refs,'@/i18n/format':{...formats,formatNumber:(locale,value,...args)=>{calls.push([locale,value]);return formats.formatNumber(locale,value,...args);}},'@/lib/nutrition/totals':totals,'@/lib/intake/drink-glyph':glyphs,'@/lib/intake/alcohol':alcohol};
 const source=readFileSync('src/lib/pipeline/card-data.ts','utf8');
 vm.runInNewContext(ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS}}).outputText,{exports,require:threadVmRequire(id=>{assert.ok(imports[id],'unexpected runtime import '+id);return imports[id];})});
 const sourceRow=structuredClone(fixture.cases[0].source);sourceRow.foodWaterMl=1234.5;sourceRow.dayHydration.totalMl=2345.67;sourceRow.itemDrinks[0].ml=1234.5;
 const result=exports.cardDataFromRow(sourceRow,'ja',cardTranslators('ja'));
 assert.ok(result.waterLine&&result.mealDrinkLine);
 assert.deepEqual(calls,[['ja',1235],['ja',2345.67],['ja',1235],['ja',300]]);
});
