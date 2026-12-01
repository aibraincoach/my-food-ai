import test from'node:test';import assert from'node:assert/strict';import{matchFood}from'../src/lib/fdc/match.ts';
test('millilitre references require explicit volume eligibility; gram-only food callers retain their default',async()=>{
 const food={fdcId:99,description:'Coffee',dataType:'Branded',servingSizeUnit:'ml',foodNutrients:[{nutrientId:1008,nutrientName:'Energy',unitName:'KCAL',value:1}]};
 const deps={search:async()=>[food],choose:async(_name,_caption,foods)=>({id:foods[0]?.fdcId??null,query:null,reason:'Scripted compatible reference'})};
 assert.equal((await matchFood('Coffee','',deps)).food,null);
 assert.equal((await matchFood('Coffee','',{...deps,allowVolume:true})).food?.fdcId,99);
});
