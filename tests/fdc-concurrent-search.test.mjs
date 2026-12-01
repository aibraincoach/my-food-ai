import test from 'node:test';import assert from 'node:assert/strict';
process.env.FDC_API_KEY='scripted';process.env.NEXT_PUBLIC_SUPABASE_URL='https://trace.invalid';process.env.SUPABASE_SECRET_KEY='scripted';
const {searchFoods}=await import('../src/lib/fdc/client.ts');
test('broad and strict overlap, concurrent identical searches share one pair, settled requests are discarded',async()=>{
 const original=fetch;let requests=[],release;let gate=new Promise(r=>release=r);
 const db={from(){return{select(){return this;},eq(){return this;},maybeSingle:async()=>({data:null,error:null}),upsert:async()=>({error:null})};}};
 globalThis.fetch=async(input,init)=>{if(new URL(input).hostname==='trace.invalid')return new Response(null,{status:201});const body=JSON.parse(init.body);requests.push(body);await gate;return Response.json({foods:[{fdcId:body.query.startsWith('+')?2:1,description:'Rice',dataType:'Foundation',foodNutrients:[]}]});};
 try{const pending=Promise.all(Array.from({length:6},()=>searchFoods(db,'rice')));for(let n=0;n<20&&requests.length<2;n++)await new Promise(r=>setTimeout(r,2));assert.equal(requests.length,2,'both requests must be in flight before either is released');release();const rows=await pending;for(const row of rows)assert.deepEqual(row.map(f=>f.fdcId),[1,2]);assert.equal(requests.length,2);gate=Promise.resolve();await searchFoods(db,'rice');assert.equal(requests.length,4,'no resolved promise replaces the database cache');}finally{globalThis.fetch=original;}
});
