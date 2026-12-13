import test from 'node:test';import assert from 'node:assert/strict';
process.env.MODEL_API_BASE_URL='http://127.0.0.1:1/v1';process.env.MODEL_API_KEY='offline-screening';
const {identifyMeal}=await import('../src/lib/pipeline/analyze.ts');
const {traceContext}=await import('../src/lib/trace/context.ts');
const segmented={postId:'fixture',userId:'fixture',photoWidth:1,photoHeight:1,regions:[]};
for(const answer of ['none','sexual','nudity','minor_sexual_or_abusive','violence',undefined,true,'NONE'])test('same photo analysis preserves food and screens answer '+String(answer),async()=>{
 const original=globalThis.fetch;let calls=0;
 globalThis.fetch=async(input,init)=>{assert.equal(new URL(input).origin,'http://127.0.0.1:1');calls++;const request=JSON.parse(init.body);assert.ok(request.text.format.schema.required.includes('photo_safety'));assert.match(request.instructions,/Screen every attached photo/);const payload={items:[{name:'Soup',region_index:null,portion_text:'1 bowl',portion_grams:200,confidence:1,wine:null}],summary:'Soup',needs_input:null,nutrition_label:false,...(answer===undefined?{}:{photo_safety:answer})};return Response.json({status:'completed',output:[{type:'message',content:[{type:'output_text',text:JSON.stringify(payload)}]}]});};
 try{const rows=[];const named=await traceContext.run({postId:null,traceRows:rows},()=>identifyMeal(Uint8Array.of(1),'image/jpeg',null,segmented));assert.equal(calls,1,'screening uses the existing photo-analysis request');assert.equal(named.captionOnly[0].name,'Soup');assert.equal(named.photoSafety,['none','sexual','nudity','minor_sexual_or_abusive','violence'].includes(answer)?answer:'unknown');assert.equal(named.photoSafety==='none',answer==='none','missing or malformed screening cannot certify public access');}finally{globalThis.fetch=original;}
});
test('caption-only naming does not create a photo screening decision',async()=>{
 const original=globalThis.fetch;globalThis.fetch=async()=>Response.json({status:'completed',output:[{type:'message',content:[{type:'output_text',text:JSON.stringify({items:[],summary:'No food',needs_input:null,nutrition_label:false})}]}]});
 try{const named=await traceContext.run({postId:null,traceRows:[]},()=>identifyMeal(null,'image/jpeg','Soup',segmented));assert.equal('photoSafety'in named,false);}finally{globalThis.fetch=original;}
});
