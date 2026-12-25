import test from 'node:test';import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';
process.env.MODEL_API_BASE_URL='http://127.0.0.1:1/v1';process.env.MODEL_API_KEY='offline-photo-check';
const {tryQuickPhotoCheck}=await import('../src/lib/moderation/quick-photo-check.ts');
const {traceContext}=await import('../src/lib/trace/context.ts');
const {withModelBudget}=await import('../src/lib/limits/model-budget.ts');
const photo=Uint8Array.of(1,2,3);
async function ask(answer,run=()=>tryQuickPhotoCheck([photo,photo])){
 const original=globalThis.fetch,sent=[],rows=[];globalThis.fetch=async(input,init)=>{sent.push(JSON.parse(init.body));return answer(init.signal);};
 try{const result=await traceContext.run({postId:null,traceRows:rows},run);return{result,sent,rows};}finally{globalThis.fetch=original;}
}
const says=word=>()=>Response.json({status:'completed',output:[{type:'message',content:[{type:'output_text',text:JSON.stringify({photo_safety:word})}]}],usage:{input_tokens:900,output_tokens:8}});
test('one request with the photos and nothing a person wrote; the answer is only recorded',async()=>{
 for(const word of ['none','nudity']){
  const {result,sent,rows}=await ask(says(word));
  assert.equal(result,undefined,'no verdict comes back to the caller');assert.equal(sent.length,1);
  assert.deepEqual(sent[0].input[0].content.map(part=>part.type),['input_image','input_image']);
  assert.equal(rows.length,1);assert.equal(rows[0].kind,'photo_check');assert.match(rows[0].response_text,new RegExp(word));assert.equal(rows[0].error,null);
  assert.doesNotMatch(rows[0].request_text,/base64/,'the record holds no picture');
 }
});
test('a refused, broken or failed answer never fails the meal',async()=>{
 for(const answer of [()=>new Response('no',{status:400}),()=>new Response('{'),()=>{throw new TypeError('network');}]){
  const {result,rows}=await ask(answer);assert.equal(result,undefined);assert.equal(rows.at(-1).kind,'photo_check');assert.ok(rows.at(-1).error);
 }
});
test('no photo, or a guest whose calls are counted: nothing is sent',async()=>{
 assert.equal((await ask(says('none'),()=>tryQuickPhotoCheck([]))).sent.length,0);
 const db={rpc(){throw Error('the allowance must not be touched');}};
 assert.equal((await ask(says('none'),()=>withModelBudget(db,{userId:'guest'},()=>tryQuickPhotoCheck([photo])))).sent.length,0);
});
test('nothing but the record knows about the check',()=>{
 const code=readFileSync('src/lib/moderation/quick-photo-check.ts','utf8');
 assert.doesNotMatch(code,/record_photo_screen|recordScreenedPhotoInputs|createAdminClient/);
});
const hangs=signal=>new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(signal.reason),{once:true}));
test('a silent service holds the meal for 5 seconds at most, and is asked once',{timeout:12000},async()=>{
 const from=Date.now(),{sent,rows}=await ask(hangs);
 assert.ok(Date.now()-from<6500,'stops at its limit');assert.equal(sent.length,1);assert.equal(rows.length,1);assert.ok(rows[0].error);
});
test('when the food answer fails, the check stops with it',async()=>{
 const stop=new AbortController(),from=Date.now();setTimeout(()=>stop.abort(),50);
 const {rows}=await ask(hangs,()=>tryQuickPhotoCheck([photo],stop.signal));
 assert.ok(Date.now()-from<1500);assert.equal(rows[0].kind,'photo_check');
});
test('the owner\'s counts of failed calls leave the trial out',()=>{
 const code=readFileSync('src/lib/admin/stats.ts','utf8');
 assert.equal(code.split('.neq("kind", "photo_check").not("error", "is", null)').length-1,2);assert.equal(code.match(/from\("model_calls"\)[^\n]*not\("error"/g).length,2);
});
