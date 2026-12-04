import test from'node:test';import assert from'node:assert/strict';
import{priorNutritionTrusted}from'../src/lib/pipeline/prior-nutrition.ts';
import{selectedResolution,copiedResolution}from'../src/lib/nutrition/resolution.ts';
const nutrition={calories:130,protein_g:2,carbs_g:28,fat_g:0,source_ref:'7',resolution:selectedResolution('Rice','7')};
const trusted=(row=nutrition,name='Rice')=>priorNutritionTrusted([{name,item_nutrition:[row]}]);
test('selected food-row facts authorize reuse without trace records',()=>{assert.equal(trusted(),true);assert.equal(trusted({...nutrition,resolution:null}),false);assert.equal(priorNutritionTrusted([]),false);assert.equal(trusted({...nutrition,calories:0,protein_g:0,carbs_g:0,fat_g:0}),true);});
test('unknown/changed provenance and approximations never certify prior nutrition',()=>{
 for(const resolution of [null,{},JSON.stringify(nutrition.resolution),{...nutrition.resolution,name:'Egg'},{...nutrition.resolution,reference:'8'},{...nutrition.resolution,matcherVersion:'old'},{...nutrition.resolution,source:'cache'}])assert.equal(trusted({...nutrition,resolution}),false);
 for(const key of ['calories','protein_g','carbs_g','fat_g'])for(const invalid of [null,undefined,NaN,Infinity,-1])assert.equal(trusted({...nutrition,[key]:invalid}),false);
 assert.equal(trusted(nutrition,'Changed name'),false);
 for(const source_ref of ['barcode:123','barcode-own:123','estimate:rice'])assert.equal(trusted({...nutrition,source_ref}),false);
});
test('copies preserve the certified matcher and reference instead of upgrading old facts',()=>{
 assert.equal(trusted({...nutrition,resolution:copiedResolution(nutrition.resolution)}),true);
 assert.equal(copiedResolution(null),null);
 assert.equal(trusted({...nutrition,resolution:copiedResolution({...nutrition.resolution,matcherVersion:'old'})}),false);
});
test('typed MEXT reference facts use the same food-row contract',()=>{assert.deepEqual(selectedResolution('Rice','mext:01001'),{...nutrition.resolution,reference:'mext:01001'});assert.equal(trusted({...nutrition,source_ref:'mext:01001',resolution:selectedResolution('Rice','mext:01001')}),true);});
