import {localSearch} from '../fixtures/local-foods.mjs';
import vm from 'node:vm';
import ts from 'typescript';
import {readFileSync} from 'node:fs';
import {adminErrorCode} from '../../src/lib/admin/error-code.ts';
const food={fdcId:77,description:'Rice, cooked',dataType:'Foundation',foodNutrients:[{nutrientId:1008,nutrientName:'Energy',unitName:'KCAL',value:130}]};
export function fixture(localFoods=[]){const calls=[],traces=[];let stored;const job={id:'job',post_id:'post',kind:'fixture',attempts:1,error:null};const db={from(table){let selection='',query='';const q={select(s){selection=s;return q},eq(k,v){if(k==='query')query=v;return q},not(){return q},is(){return q},order(){return q},limit(){return q},gte(){return q},lte(){return q},lt(){return q},range(){return q},abortSignal(){return q},insert(rows){traces.push(...rows);return q},update(){return q},async maybeSingle(){return{data:table==='fdc_cache'?{fetched_at:new Date().toISOString(),response:{kind:'fdc-search-v4',query:query.slice('fdc-search-v4:'.length),payload:{foods:[{fdcId:77,description:food.description,dataType:food.dataType,nutrients:[[1008,'Energy','KCAL',130]]}]}}}:null,error:null}},then(f){return Promise.resolve({data:table==='jobs'&&selection==='id,error,started_at,finished_at'&&stored?[{id:'job',error:stored}]:[],count:0,error:null}).then(f)}};return q},rpc(name,args){if(name==='search_reference_foods')return localSearch(localFoods)(name,args);if(name==='anonymous_model_identity')return{abortSignal:async()=>({data:false,error:null})};calls.push([name,args]);if(name==='claim_owned_job')return{data:job,error:null};if(name==='fail_job'){stored=args.p_message;return{data:true,error:null}}return{data:null,error:null}}};return{db,calls,traces,get reason(){return stored}};}

export async function fixtureQueueStats(db){
 let guarded=false;const exports={};
 const source=readFileSync(new URL('../../src/lib/admin/stats.ts',import.meta.url),'utf8');
 vm.runInNewContext(ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports,Date,require(name){
  if(name==='server-only')return{};
  if(name==='./owner')return{requireOwner:async()=>{guarded=true;}};
  if(name==='@/lib/supabase/admin')return{createAdminClient:()=>{if(!guarded)throw Error('Owner guard must precede service access');return db;}};
  if(name==='./error-code')return{adminErrorCode};
  throw Error('Unexpected stats dependency '+name);
 }});
 return exports.getQueueStats();
}
