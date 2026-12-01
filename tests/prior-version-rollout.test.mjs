import test from'node:test';import assert from'node:assert/strict';
import{certifiedPriorNutrition}from'../src/lib/pipeline/prior-version.ts';
import{selectedResolution}from'../src/lib/nutrition/resolution.ts';
test('only persisted current food facts certify prior rows, with no legacy backfill',()=>{
 for(const rows of [undefined,[],[{source_ref:'7'}],[{matcher_version:'fdc-reference-v9',calories:1,protein_g:1,carbs_g:1,fat_g:1}]])assert.equal(certifiedPriorNutrition(rows),false);
 const row={resolution:selectedResolution('Rice','7'),source_ref:'7',calories:1,protein_g:1,carbs_g:1,fat_g:1};assert.equal(certifiedPriorNutrition([row,{...row}]),true);assert.equal(certifiedPriorNutrition([row,{...row,source_ref:'8'}]),false);
});
