import test from 'node:test';import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
process.env.MODEL_API_BASE_URL='http://127.0.0.1:1/v1';process.env.MODEL_API_KEY='offline-screening';
const {withPhotoScreening,noteLoadedScreenPhoto}=await import('../src/lib/moderation/photo-screen-context.ts');
const {readRemainder}=await import('../src/lib/meta/remainder.ts');
const {replayCorrection}=await import('../src/lib/worker/jobs/correct.ts');
const {traceContext}=await import('../src/lib/trace/context.ts');
const generation='10000000-0000-4000-8000-000000000001',media='20000000-0000-4000-8000-000000000001',path='owner/post/0.jpg';
const bytes=Uint8Array.of(1,2,3),sha256=createHash('sha256').update(bytes).digest('hex');
function fixture(){
 const writes=[];
 const db={from(table){
  const data=table==='post_photo_screens'?[{media_id:media,generation,post_media:{storage_path:path}}]:table==='post_media'?[{storage_path:path}]:{user_id:'owner',author_locale:'en',caption:'Soup'};
  const result={data,error:null};const q={select(){return q;},eq(){return q;},order(){return q;},abortSignal(){return q;},async limit(){return result;},async maybeSingle(){return result;},async single(){return result;},then(resolve){resolve(result);}};return q;
 },storage:{from(){return{async download(){return{data:new Blob([bytes],{type:'image/jpeg'}),error:null};}};}},async rpc(name,args){assert.equal(name,'record_photo_screen');writes.push(args);return{data:true,error:null};}};
 return{db,writes};
}
for(const kind of ['correction','remainder'])for(const answer of ['none','violence',undefined])test(`${kind} screens its existing model photo input; ${String(answer)}`,async()=>{
 const f=fixture(),original=globalThis.fetch;let calls=0;
 globalThis.fetch=async(input,init)=>{
  assert.equal(new URL(input).origin,'http://127.0.0.1:1');calls++;
  const body=JSON.parse(init.body);assert.ok(body.text.format.schema.required.includes('photo_safety'));assert.match(body.instructions,/Screen every attached photo/);
  const image=body.input[0].content.find(value=>value.type==='input_image');assert.deepEqual(Buffer.from(image.image_url.split(',')[1],'base64'),Buffer.from(bytes));
  const result=kind==='correction'?{items:[],reply:'No changes',needs_input:null}:{matches_meal:true,clear_photo:true,items:[{index:0,remaining_grams:20,total_count:null,remaining_count:null,unit:null}]};
  if(answer!==undefined)result.photo_safety=answer;
  return Response.json({status:'completed',output:[{type:'message',content:[{type:'output_text',text:JSON.stringify(result)}]}]});
 };
 try{
  await withPhotoScreening(f.db,{id:'job',post_id:'post'},()=>traceContext.run({postId:null,traceRows:[]},async()=>{
   if(kind==='correction')await replayCorrection(f.db,'post',[],[],[]);
   else {await noteLoadedScreenPhoto(path,new Blob([bytes]));await readRemainder(bytes,[{index:0,name:'Soup',grams:100}]);}
  }));
  assert.equal(calls,1);assert.equal(f.writes.length,1);assert.equal(f.writes[0].p_verdict,answer??'unknown');
  assert.deepEqual(f.writes[0].p_expected,[{media_id:media,generation,sha256}]);
 }finally{globalThis.fetch=original;}
});
test('a flagged unrelated remainder still records its hold before the meal mismatch refusal',async()=>{
 const f=fixture(),original=globalThis.fetch;
 globalThis.fetch=async()=>Response.json({status:'completed',output:[{type:'message',content:[{type:'output_text',text:JSON.stringify({matches_meal:false,clear_photo:true,photo_safety:'violence',items:[]})}]}]});
 try{
  await assert.rejects(withPhotoScreening(f.db,{id:'job',post_id:'post'},()=>traceContext.run({postId:null,traceRows:[]},async()=>{
   await noteLoadedScreenPhoto(path,new Blob([bytes]));await readRemainder(bytes,[{index:0,name:'Soup',grams:100}]);
  })),/leftovers_photo_mismatch/);
  assert.equal(f.writes[0].p_verdict,'violence');
 }finally{globalThis.fetch=original;}
});
