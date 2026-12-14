import test from 'node:test';import assert from 'node:assert/strict';
process.env.MODEL_API_BASE_URL='http://127.0.0.1:1/v1';process.env.MODEL_API_KEY='offline-screening';
const {withPhotoScreening,remainingScreenPhotos,recordScreenedPhotoInputs,noteLoadedScreenPhoto}=await import('../src/lib/moderation/photo-screen-context.ts');
const {screenRemainingPhotos}=await import('../src/lib/moderation/remaining-photos.ts');
const {photoInputDigest}=await import('../src/lib/moderation/screened-photo.ts');
const {withJobPhotos}=await import('../src/lib/pipeline/photo-loader.ts');
const {traceContext}=await import('../src/lib/trace/context.ts');
function fixture({count=1,verdict='pending',known=false,released=false,generation='10000000-0000-4000-8000-000000000001'}={}){
 const bytes=Uint8Array.of(1,2,3),writes=[],reads=[],rows=Array.from({length:count},(_,i)=>({media_id:`20000000-0000-4000-8000-${String(i).padStart(12,'0')}`,generation,verdict,released,source_sha256:known?photoInputDigest(bytes):null,post_media:{storage_path:`owner/post/${i}.jpg`}}));
 const db={from(table){const q={select(){return q;},eq(){return q;},async limit(){return{data:rows,error:null};},async maybeSingle(){return{data:{user_id:'owner'},error:null};}};return q;},storage:{from(){return{async download(path){reads.push(path);return{data:new Blob([bytes],{type:'image/jpeg'}),error:null};}};}},async rpc(name,args){assert.equal(name,'record_photo_screen');assert.ok(args.p_expected.length<=8);writes.push(args);return{data:true,error:null};}};
 return{db,bytes,writes,reads};
}
for(const answer of ['none','violence',undefined])test(`recipe/retry pending pictures get one bounded observation; ${String(answer)}`,async()=>{
 const f=fixture(),saved=globalThis.fetch;let calls=0;
 globalThis.fetch=async()=>{calls++;return Response.json({status:'completed',output:[{type:'message',content:[{type:'output_text',text:JSON.stringify({items:[],summary:'No food',needs_input:null,nutrition_label:false,...(answer?{photo_safety:answer}:{})})}]}]});};
 try{await withPhotoScreening(f.db,{id:'job',post_id:'post'},()=>withJobPhotos(()=>traceContext.run({postId:null,traceRows:[]},async()=>{
  await screenRemainingPhotos(f.db);await screenRemainingPhotos(f.db);
  assert.deepEqual(remainingScreenPhotos().paths,[],'unknown does not immediately rerun');
 })));assert.equal(calls,1);assert.equal(f.reads.length,1);assert.equal(f.writes[0].p_verdict,answer??'unknown');
 }finally{globalThis.fetch=saved;}
});
test('already screened or flagged known bytes do not invoke the model on an initialized retry',async()=>{
 const saved=globalThis.fetch;globalThis.fetch=async()=>{throw Error('unnecessary model call');};
 try{for(const verdict of ['none','violence']){const f=fixture({known:true,verdict});await withPhotoScreening(f.db,{id:'job',post_id:'post'},()=>screenRemainingPhotos(f.db));assert.equal(f.reads.length,0);assert.equal(f.writes.length,0);}}finally{globalThis.fetch=saved;}
});
test('several media with identical observed bytes preserve the eight-entry RPC bound',async()=>{
 const f=fixture({count:9});await withPhotoScreening(f.db,{id:'job',post_id:'post'},async()=>{
  for(let i=0;i<9;i++)await noteLoadedScreenPhoto(`owner/post/${i}.jpg`,new Blob([f.bytes]));
  await recordScreenedPhotoInputs([photoInputDigest(f.bytes)],'none');
 });
 assert.deepEqual(f.writes.map(write=>write.p_expected.length),[8,1]);
});

test('owner-released pending and unknown photos never call screening on a nutrition shortcut',async()=>{
 const saved=globalThis.fetch;let calls=0;globalThis.fetch=async()=>{calls++;throw Error('provider unavailable must not fail released nutrition');};
 try{for(const verdict of ['pending','unknown']){const f=fixture({known:true,verdict,released:true});await withPhotoScreening(f.db,{id:'job',post_id:'post'},()=>screenRemainingPhotos(f.db));assert.equal(f.reads.length,0);assert.equal(f.writes.length,0);}assert.equal(calls,0);}finally{globalThis.fetch=saved;}
});
test('a replacement generation after an owner release still requires screening',async()=>{
 const saved=globalThis.fetch;let calls=0;globalThis.fetch=async()=>{calls++;return Response.json({status:'completed',output:[{type:'message',content:[{type:'output_text',text:JSON.stringify({items:[],summary:'No food',needs_input:null,nutrition_label:false,photo_safety:'none'})}]}]});};
 try{const released=fixture({known:true,verdict:'unknown',released:true});await withPhotoScreening(released.db,{id:'old-job',post_id:'post'},()=>screenRemainingPhotos(released.db));assert.equal(calls,0);
 const replaced=fixture({generation:'10000000-0000-4000-8000-000000000002'});await withPhotoScreening(replaced.db,{id:'new-job',post_id:'post'},()=>withJobPhotos(()=>traceContext.run({postId:null,traceRows:[]},()=>screenRemainingPhotos(replaced.db))));assert.equal(calls,1);assert.equal(replaced.reads.length,1);assert.equal(replaced.writes[0].p_verdict,'none');assert.equal(replaced.writes[0].p_expected[0].generation,'10000000-0000-4000-8000-000000000002');}finally{globalThis.fetch=saved;}
});


test('screen recovery sends only the selected generation through the regular identify policy',async()=>{
 const f=fixture({count:2}),saved=globalThis.fetch;
 const media='20000000-0000-4000-8000-000000000001',generation='10000000-0000-4000-8000-000000000001';
 const sha256=photoInputDigest(f.bytes),recovery=[{media_id:media,generation,sha256}];
 let calls=0;
 globalThis.fetch=async()=>{
  calls++;
  return Response.json({status:'completed',output:[{type:'message',content:[{type:'output_text',text:JSON.stringify({
   items:[],summary:'No food',needs_input:null,nutrition_label:false,photo_safety:'none'
  })}]}]});
 };
 const run=(fixture,selection)=>withPhotoScreening(fixture.db,{id:'repair',post_id:'post'},
  ()=>withJobPhotos(()=>traceContext.run({postId:null,traceRows:[]},()=>screenRemainingPhotos(fixture.db))),selection);
 try{
  await run(f,recovery);
  assert.deepEqual(f.reads,['owner/post/1.jpg']);
  assert.deepEqual(f.writes[0].p_expected,recovery);
  assert.equal(calls,1);
  await assert.rejects(run(f,[{...recovery[0],sha256:'b'.repeat(64)}]),/differ from the approved certificate/);
  assert.equal(calls,1,'Invalid bytes reached the model');
  const recorded=fixture({count:2,known:true,verdict:'none'});
  await run(recorded,recovery);
  assert.equal(recorded.reads.length,0);
  assert.equal(calls,1,'Already-recorded bytes were re-screened');
 }finally{
  globalThis.fetch=saved;
 }
});
