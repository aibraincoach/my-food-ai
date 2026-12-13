import test from'node:test';import assert from'node:assert/strict';
import{closestReferenceEligible}from'../src/lib/fdc/approximate.ts';
import{preparedReferenceRefusal}from'../src/lib/fdc/prepared-reference.ts';
import{matchFood}from'../src/lib/fdc/match.ts';
const food=(description,calories,id=1)=>({fdcId:id,description,dataType:'SR Legacy',foodNutrients:[{nutrientId:1008,nutrientName:'Energy',unitName:'KCAL',value:calories}]});
test('planner universal910 APP cap admits boundary and refuses excess for exact and closest paths outside sourced cohorts',async()=>{
 for(const[name,description]of[['Olive oil','Olive oil'],['Raw almonds','Nuts, almonds, raw'],['Roasted duck','Duck, roasted']]){
  const boundary=food(description,910),over=food(description,910.01,2);
  assert.equal(preparedReferenceRefusal(name,boundary),null);assert.equal(preparedReferenceRefusal(name,over),'density');
  assert.equal(closestReferenceEligible(name,boundary),true);assert.equal(closestReferenceEligible(name,over),false);
  const result=await matchFood(name,'',{search:async()=>[over,boundary],choose:async(_n,_c,rows)=>{assert.deepEqual(rows.map(row=>row.fdcId),[1]);return{id:1,query:null,reason:'Same food/state within planner policy'};}});
  assert.equal(result.food.fdcId,1);
 }
});
test('same kind/state and cohort-specific caps gate closest candidates',()=>{
 for(const[name,description,ceiling]of[['Chicken soup','Soup, chicken, prepared',200],['Fried pasta','Pasta, cooked',300],['Chicken curry','Curry, chicken, cooked',300]]){
  assert.equal(closestReferenceEligible(name,food(description,ceiling)),true);assert.equal(closestReferenceEligible(name,food(description,ceiling+0.01)),false);
 }
 for(const[name,description]of[['Roasted duck','Beef, roasted'],['Roasted duck','Duck, raw'],['Raw almonds','Almonds, roasted'],['Dry almonds','Almonds, raw'],['Fried pasta','Pasta, dry'],['Chicken soup','Rice, cooked']])assert.equal(closestReferenceEligible(name,food(description,100)),false,name+' <- '+description);
});
