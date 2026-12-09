import test from 'node:test';import assert from 'node:assert/strict';
import {FOOD_MATCH_VERSION} from '../src/lib/fdc/version.ts';
import {certifiedPriorNutrition} from '../src/lib/pipeline/prior-version.ts';
import {selectedResolution,resolutionTrusted} from '../src/lib/nutrition/resolution.ts';
test('old density-policy certificates cannot certify fresh drink resolution',()=>{
 const old={calories:2.4,protein_g:0,carbs_g:0,fat_g:0,source_ref:'171890',resolution:{source:'selected',name:'Coffee',reference:'171890',matcherVersion:'food-reference-v11-hotpot-mext'}};
 assert.notEqual(FOOD_MATCH_VERSION,'food-reference-v11-hotpot-mext');assert.equal(certifiedPriorNutrition([old]),false);assert.equal(resolutionTrusted(old.resolution,'Coffee','171890'),false);
 const current={...old,resolution:selectedResolution('Coffee','171890')};assert.equal(certifiedPriorNutrition([current]),true);assert.equal(resolutionTrusted(current.resolution,'Coffee','171890'),true);
});
