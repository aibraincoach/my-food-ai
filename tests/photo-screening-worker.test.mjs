import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
process.env.MODEL_API_BASE_URL='http://127.0.0.1:1/v1';process.env.MODEL_API_KEY='offline-screening';
const {withPhotoScreening,noteLoadedScreenPhoto,recordScreenedPhotoInputs}=await import('../src/lib/moderation/photo-screen-context.ts');
const {identifyMeal}=await import('../src/lib/pipeline/analyze.ts');
const {traceContext}=await import('../src/lib/trace/context.ts');
const generation='10000000-0000-4000-8000-000000000001',media='20000000-0000-4000-8000-000000000001';
const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
function fixture({accepted=true,error=null}={}){
 const events=[],writes=[];
 const db={from(table){assert.equal(table,'post_photo_screens');return{select(){return this;},eq(){return this;},async limit(n){assert.equal(n,101);events.push('snapshot');return{data:[{media_id:media,generation,post_media:{storage_path:'owner/post/0.jpg'}}],error,status:503};}};},async rpc(name,args){assert.equal(name,'record_photo_screen');writes.push(args);return{data:accepted,error:null};}};
 return{db,events,writes};
}
test('only a loaded source whose digest is an actual model input is certified',async()=>{
 const f=fixture(),bytes=Uint8Array.of(1,2,3),other=Uint8Array.of(3,2,1);
 await withPhotoScreening(f.db,{id:'job',post_id:'post'},async()=>{
  assert.deepEqual(f.events,['snapshot']);
  await noteLoadedScreenPhoto('owner/post/0.jpg',new Blob([bytes]));
  await recordScreenedPhotoInputs([digest(other)],'none');assert.equal(f.writes.length,0);
  await recordScreenedPhotoInputs([digest(bytes)],undefined);
 });
 assert.deepEqual(f.writes,[{p_post:'post',p_job:'job',p_expected:[{media_id:media,generation,sha256:digest(bytes)}],p_verdict:'unknown'}]);
});
test('snapshot failure prevents input loading, and a changed generation refuses the decision',async()=>{
 const bad=fixture({error:{message:'unavailable'}});let ran=false;
 await assert.rejects(withPhotoScreening(bad.db,{id:'job',post_id:'post'},async()=>{ran=true;}));assert.equal(ran,false);
 const stale=fixture({accepted:false}),bytes=Uint8Array.of(1);
 await assert.rejects(withPhotoScreening(stale.db,{id:'job',post_id:'post'},async()=>{
  await noteLoadedScreenPhoto('owner/post/0.jpg',new Blob([bytes]));await recordScreenedPhotoInputs([digest(bytes)],'none');
 }),/changed during screening/);
});
for(const accepted of [true,false])test(`actual identify serializes checked input once; decision ${accepted?'succeeds':'refuses without provider replay'}`,async()=>{
 const f=fixture({accepted}),bytes=Uint8Array.of(1,2,3),original=Uint8Array.from(bytes),saved=globalThis.fetch;let calls=0;
 globalThis.fetch=async(input,init)=>{
  assert.equal(new URL(input).origin,'http://127.0.0.1:1');calls++;
  const body=JSON.parse(init.body),image=body.input[0].content.find(item=>item.type==='input_image');
  assert.deepEqual(Buffer.from(image.image_url.split(',')[1],'base64'),Buffer.from(original));
  bytes.fill(9); // Model output arrives after the caller's buffer changed.
  return Response.json({status:'completed',output:[{type:'message',content:[{type:'output_text',text:JSON.stringify({items:[],summary:'No food',needs_input:null,nutrition_label:false,photo_safety:'none'})}]}]});
 };
 try{
  const run=()=>withPhotoScreening(f.db,{id:'job',post_id:'post'},async()=>{
   await noteLoadedScreenPhoto('owner/post/0.jpg',new Blob([original]));
   return traceContext.run({postId:null,traceRows:[]},()=>identifyMeal(bytes,'image/jpeg',null,{postId:'post',userId:'owner',photoWidth:1,photoHeight:1,regions:[]}));
  });
  if(accepted)await run();else await assert.rejects(run(),/changed during screening/);
  assert.equal(calls,1);assert.equal(f.writes.length,1);assert.equal(f.writes[0].p_expected[0].sha256,digest(original));
 }finally{globalThis.fetch=saved;}
});
