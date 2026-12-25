import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';
import {retainedLeftoversReceipt} from '../src/lib/pipeline/retained-leftovers.ts';
import {ioError} from '../src/lib/worker/io-error.ts';
import {ApiError,isRetriable} from '../src/lib/worker/errors.ts';
import {failureMessageKey} from '../src/lib/worker/failure-message.ts';

const source=fs.readFileSync(new URL('../src/lib/worker/replay-food-base.ts',import.meta.url),'utf8');
const code=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
function load(replayed){
 const exports={};
 new Function('require','exports',code)(name=>{
  if(name==='@/lib/pipeline/retained-leftovers')return {retainedLeftoversReceipt};
  if(name==='@/lib/worker/io-error')return {ioError};
  if(name==='./jobs/correct')return {replayCorrection(){assert.fail('No correction fixture was requested');}};
  if(name==='./jobs/remainder')return {replayRemainder:async(_admin,path,items)=>{replayed.push(path);return items.map(item=>({...item,nutrition:{...item}}));}};
  if(name==='@/lib/media/paths')return {isOwnedPhotoPath:path=>path.startsWith('owner/post/')};
  throw Error('Unexpected source dependency '+name);
 },exports);
 return exports.replayFoodBase;
}
const initial=[{id:'item',name:'Toast',portion_grams:100,portion_text:'100 g',calories:200,micronutrients:[],source_ref:'123'}];
function database(receipts,error=null){
 const calls=[];
 return {calls,from(table){assert.equal(table,'jobs');calls.push(['from',table]);const query={select(value){calls.push(['select',value]);return query;},eq(key,value){calls.push(['eq',key,value]);return query;},contains(key,value){calls.push(['contains',key,value]);return Promise.resolve({data:receipts,error,status:error?503:200});}};return query;}};
}
const photo=id=>({id,storage_path:'owner/post/'+id+'.jpg'});
const receipt=(photoId,applied=true)=>({id:'job-'+photoId,payload:{remainder_photo_id:photoId,remainder_applied:applied}});
test('food rebuild replays accepted photo instead of newer rejected photo; retains input photo fence',async()=>{
 const photos=[photo('accepted'),photo('rejected')],before=structuredClone(photos),db=database([receipt('rejected',false),receipt('accepted')]),replayed=[];
 await load(replayed)(db,'post',initial,[],photos,'owner');
 assert.deepEqual(replayed,['owner/post/accepted.jpg']);assert.deepEqual(photos,before);
 assert.deepEqual(db.calls,[['from','jobs'],['select','id,payload,created_at,finished_at'],['eq','post_id','post'],['eq','kind','remainder'],['contains','payload',{remainder_applied:true}]]);
});
test('rejected-only photos trigger no provider replay and preserve full base numbers',async()=>{
 const db=database([receipt('rejected',false)]),replayed=[];
 const result=await load(replayed)(db,'post',initial,[],[photo('rejected')],'owner');
 assert.deepEqual(replayed,[]);assert.equal(result.items,initial);assert.equal(result.rows[0].nutrition.calories,200);
});
test('newest accepted photo wins, not newest receipt or a removed photo',async()=>{
 const db=database([receipt('removed'),receipt('first'),receipt('last')]),replayed=[];
 await load(replayed)(db,'post',initial,[],[photo('first'),photo('last'),photo('rejected')],'owner');
 assert.deepEqual(replayed,['owner/post/last.jpg']);
});
test('no leftovers photos means no receipt query or provider replay',async()=>{
 const db={from(){assert.fail('No receipt query needed');}},replayed=[];
 const result=await load(replayed)(db,'post',initial,[],[],'owner');assert.deepEqual(replayed,[]);assert.equal(result.items,initial);
});
test('receipt transport failure refuses before any photo/provider replay',async()=>{
 const db=database(null,{message:'fixture unavailable'}),replayed=[];
 await assert.rejects(()=>load(replayed)(db,'post',initial,[],[photo('accepted')],'owner'),/Accepted leftovers receipts could not be read/);assert.deepEqual(replayed,[]);
});
test('plain and422 quantity/photo refusals share final retry and localized failure semantics',()=>{
 for(const[reason,key]of[['leftovers_quantity_unrepresentable','failureLeftoversQuantity'],['leftovers_photo_mismatch','failureLeftoversMismatch']]){
  for(const error of[new Error(reason),new ApiError(422,'',reason)]){assert.equal(isRetriable(error),false);assert.equal(error.message,reason);assert.equal(failureMessageKey(error.message),key);}
 }
});
