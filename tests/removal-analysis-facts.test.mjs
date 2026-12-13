import{freshAnalysisHarness}from'./fixtures/fresh-analysis-module.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
function moduleFor(named,match){return freshAnalysisHarness('src/lib/worker/removal-analysis-base.ts',match,named).exports;}
const resolution={source:'unavailable',name:'Rice',code:'no_match',detail:'No matching reference.'};
for(const openFailed of [false,true])test('fresh removal base carries resolution and identification, openFailed='+openFailed,async()=>{
 const named={regions:[],captionOnly:[{name:'Rice',portionGrams:100,portionText:'100 g'}],identification:{model:'muse-spark-1.3',host:'meta',openFailed}};
 const match={food:null,unavailable:{code:'no_match',detail:'No matching reference.'},resolution};
 const admin={from(){return{select(){return this},eq(){return this},abortSignal(){return this},single:async()=>({data:{caption:'Rice'},error:null,status:200})}}};
 const base=await moduleFor(named,match).freshRemovalAnalysisBase(admin,'post',{id:'job',started_at:null,payload:{}},['food']);
 if(!openFailed)assert.deepEqual(base.rows[0].nutrition.resolution,resolution);
 assert.deepEqual(base.identification,{model:'muse-spark-1.3',host:'meta',openFailed,isLabel:false});
 assert.deepEqual(moduleFor(named,match).removalBaseItems(base)[0].resolution,resolution);
});
