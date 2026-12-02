import test from'node:test';import assert from'node:assert/strict';import{matchFood}from'../src/lib/fdc/match.ts';
test('millilitre references require explicit volume eligibility; gram-only food callers retain their default',async()=>{
 const food={fdcId:99,description:'Coffee',dataType:'Branded',servingSizeUnit:'ml',foodNutrients:[{nutrientId:1008,nutrientName:'Energy',unitName:'KCAL',value:1}]};
 const deps={search:async()=>[food],choose:async(_name,_caption,foods)=>({id:foods[0]?.fdcId??null,query:null,reason:'Scripted compatible reference'})};
 assert.equal((await matchFood('Coffee','',deps)).food,null);
 assert.equal((await matchFood('Coffee','',{...deps,allowVolume:true})).food?.fdcId,99);
});
test('an ml token does not admit ml-basis soup, sauce or yogurt-food candidates',async()=>{
 for(const [name,category] of [['Miso soup','Soups, sauces, and gravies'],['Tomato sauce','Vegetables and Vegetable Products'],['Yogurt','Dairy and Egg Products']]){
  const nutrients=[{nutrientId:1008,nutrientName:'Energy',unitName:'KCAL',value:42}];
  const ml={fdcId:99,description:name,dataType:'Branded',servingSizeUnit:'ml',foodCategory:category,foodNutrients:nutrients};
  const gram={...ml,fdcId:100,dataType:'SR Legacy',servingSizeUnit:undefined};
  const result=await matchFood(name,'250 ml',{allowVolume:true,search:async()=>[ml,gram],choose:async(_n,_c,foods)=>{assert.deepEqual(foods.map(f=>f.fdcId),[100]);return{id:100,query:null,reason:'Scripted same food in grams'}}});
  assert.equal(result.food.fdcId,100);
 }
});

test('record-classified milk can still use its native ml basis without a name-only widening',async()=>{
 const food={fdcId:99,description:'Milk, whole',dataType:'Branded',servingSizeUnit:'ml',foodCategory:'Dairy and Egg Products',foodNutrients:[{nutrientId:1008,nutrientName:'Energy',unitName:'KCAL',value:60}]};
 const result=await matchFood('Whole milk','250 ml',{allowVolume:true,search:async()=>[food],choose:async(_n,_c,foods)=>({id:foods[0]?.fdcId??null,query:null,reason:'Scripted native-volume milk'})});
 assert.equal(result.food?.fdcId,99);
});
