import{freshAnalysisHarness as harness}from'./fixtures/fresh-analysis-module.mjs';
import test from 'node:test';import assert from 'node:assert/strict';
const food={fdcId:7,description:'Rice, white, cooked',dataType:'SR Legacy',foodNutrients:[{nutrientId:1008,nutrientName:'Energy',value:130,unitName:'KCAL'}]};
const facts={source:'selected',name:'Rice',matcherVersion:'fdc-reference-v9',reference:'7'};
for(const unavailable of[false,true])for(const path of['fresh','removal'])test(path+' record metadata pair, non-FDC='+unavailable,async()=>{
 const match=unavailable?{food:{...food,approximation:{kind:'estimate',basis:'Rice'}},unavailable:null,resolution:null}:{food,unavailable:null,resolution:facts};
 const h=harness(path==='fresh'?'src/lib/pipeline/persist.ts':'src/lib/worker/removal-analysis-base.ts',match);
 let row;if(path==='fresh'){await h.exports.persistAnalysis(h.admin,h.named,undefined,'job');row=h.writes.find(w=>w.name==='persist_analysis_with_facts').args.p_items[0].nutrition;}
 else row=(await h.exports.freshRemovalAnalysisBase(h.admin,'post',{id:'job',started_at:null,payload:{}},['food'])).rows[0].nutrition;
 assert.equal(row.record_description,unavailable?null:food.description);assert.equal(row.record_data_type,unavailable?null:food.dataType);assert.deepEqual(row.resolution,match.resolution);
 assert.equal(row.record_description===null,row.record_data_type===null);if(row.record_description!==null)assert.match(row.source_ref,/^[0-9]+$/);
});
for(const [label,ref,description,dataType]of [['filled pair','7',food.description,food.dataType],['unknown pair','7',null,null],['blend zero','0','Derived rice blend','Derived'],['blend unknown pair','0',null,null]])test('real fresh persistence carries copied '+label+' without lookup',async()=>{
 const h=harness('src/lib/pipeline/persist.ts',null);
 const copied={post_item_id:'old',calories:130,protein_g:2,carbs_g:25,fat_g:1,fibre_g:0,sugar_g:0,sodium_mg:0,micronutrients:[],source_ref:ref,record_description:description,record_data_type:dataType,resolution:ref==='7'?facts:null};
 await h.exports.persistAnalysis(h.admin,h.named,[copied],'job');
 const row=h.writes.find(w=>w.name==='persist_analysis_with_facts').args.p_items[0].nutrition;
 assert.equal(row.record_description,description);assert.equal(row.record_data_type,dataType);
 assert.equal(row.source_ref,ref);assert.equal(row.calories,copied.calories);assert.equal(h.matches.length,0,'copy must not look up another record');
 assert.deepEqual(row.resolution,ref==='7'?{...facts,source:'copied'}:null);
});
