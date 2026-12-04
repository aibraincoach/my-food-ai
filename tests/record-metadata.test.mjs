import test from 'node:test';import assert from 'node:assert/strict';import{recordMetadata}from'../src/lib/fdc/record-metadata.ts';
const food={fdcId:7,description:'Rice, white, cooked',dataType:'SR Legacy',foodNutrients:[]};
test('a real matched record keeps its exact description and data type',()=>assert.deepEqual(recordMetadata(food,'7'),{record_description:food.description,record_data_type:food.dataType}));
for(const ref of ['0','estimate:recipe','mext:01088','label','unavailable:no_match:Missing',null])test('non-FDC source keeps an unknown metadata pair: '+ref,()=>assert.deepEqual(recordMetadata(ref==='0'?{...food,fdcId:0}:food,ref),{record_description:null,record_data_type:null}));
