import test from 'node:test';
import assert from 'node:assert/strict';
import {createClient} from '@supabase/supabase-js';
import {createRequire} from 'node:module';
const correct=createRequire(import.meta.url)('../src/lib/worker/jobs/correct.ts').default;

test('caption-only correction never sends a generated nutrition card as a meal photo',async()=>{
 const saved=globalThis.fetch,key=process.env.MODEL_API_KEY;let content;
 process.env.MODEL_API_KEY='fixture';
 globalThis.fetch=async(_input,init)=>{content=JSON.parse(init.body).input[0].content;return Response.json({error:{message:'fixture stop'}},{status:400});};
 const db=createClient('http://127.0.0.1:1','fixture',{global:{fetch:async(input,init)=>{
  const url=new URL(input),path=url.pathname;
  if(path.endsWith('/posts'))return Response.json({analysis_initialized_at:'2026-10-27T00:00:00Z'});
  if(path.endsWith('/current_post_items'))return Response.json([]);
  if(path.endsWith('/post_comments'))return Response.json(url.searchParams.has('or')?[]:[{id:'comment',author:'user',body:'Add rice',created_at:'2026-10-27T00:00:00Z'}]);
  if(path.endsWith('/jobs'))return Response.json(init?.method==='PATCH'?{id:'job'}:[]);
  if(path.endsWith('/post_media'))return Response.json(url.searchParams.get('kind')==='eq.photo'?null:{storage_path:'owner/post/cards/render/card.png'});
  throw Error(`Generated card must not be downloaded: ${path}`);
 }}});
 try{
  await assert.rejects(correct(db,{id:'job',post_id:'post',payload:{}}));
  assert.ok(content,'correction reached the model using its caption/thread');
  assert.equal(content.filter(part=>part.type==='input_image').length,0);
 }finally{globalThis.fetch=saved;if(key===undefined)delete process.env.MODEL_API_KEY;else process.env.MODEL_API_KEY=key;}
});

test('corrections never download historical photo pointers outside the owning meal',async()=>{
 const saved=globalThis.fetch,key=process.env.MODEL_API_KEY;
 process.env.MODEL_API_KEY='fixture';
 try{
  for(const storagePath of ['owner/post/0.jpg','victim/post/0.jpg','owner/other/0.jpg','owner/post/../other/0.jpg']){
   let downloads=0,modelCalls=0;
   globalThis.fetch=async(_input,init)=>{
    if(!JSON.parse(init.body).input)return Response.json([]);
    modelCalls++;return Response.json({error:{message:'fixture stop'}},{status:400});
   };
   const db=createClient('http://127.0.0.1:1','fixture',{global:{fetch:async(input,init)=>{
    const url=new URL(input),path=url.pathname;
    if(path.endsWith('/posts'))return Response.json({user_id:'owner',analysis_initialized_at:'2026-10-27T00:00:00Z'});
    if(path.endsWith('/current_post_items'))return Response.json([]);
    if(path.endsWith('/post_comments'))return Response.json(url.searchParams.has('or')?[]:[{id:'comment',author:'user',body:'Add rice',created_at:'2026-10-27T00:00:00Z'}]);
    if(path.endsWith('/jobs'))return Response.json(init?.method==='PATCH'?{id:'job'}:[]);
    if(path.endsWith('/post_media')){assert.equal(url.searchParams.get('kind'),'eq.photo');assert.equal(url.searchParams.get('order'),'position.asc,id.asc');
     // The carousel read (numbering) has no not_eaten filter; the sendable food-photo read does.
     if(!url.searchParams.has('not_eaten'))return Response.json([{id:'m1',position:0}]);
     assert.equal(url.searchParams.get('not_eaten'),'eq.false');return Response.json([{id:'m1',position:0,storage_path:storagePath}]);}
    if(path.includes('/storage/')){downloads++;return new Response(new Uint8Array([1]),{headers:{'Content-Type':'image/jpeg'}});}
    throw Error(`Unexpected fixture path: ${path}`);
   }}});
   await assert.rejects(correct(db,{id:'job',post_id:'post',payload:{}}));
   const expected=storagePath==='owner/post/0.jpg'?1:0;
   assert.equal(downloads,expected);
   assert.equal(modelCalls,expected,'foreign photos must not be passed to the model');
  }
 }finally{globalThis.fetch=saved;if(key===undefined)delete process.env.MODEL_API_KEY;else process.env.MODEL_API_KEY=key;}
});

test('a typed correction on a 24-photo meal sends the photo it names first, then meal order, 8 in all',async()=>{
 const saved=globalThis.fetch,key=process.env.MODEL_API_KEY;process.env.MODEL_API_KEY='fixture';
 const photos=Array.from({length:24},(_,i)=>({id:'m'+(i+1),position:i,storage_path:`owner/post/${i+1}.jpg`}));
 const downloads=[];
 try{
  globalThis.fetch=async(_input,init)=>JSON.parse(init.body).input?Response.json({error:{message:'fixture stop'}},{status:400}):Response.json([]);
  const db=createClient('http://127.0.0.1:1','fixture',{global:{fetch:async(input,init)=>{
   const url=new URL(input),path=url.pathname;
   if(path.endsWith('/posts'))return Response.json({user_id:'owner',analysis_initialized_at:'2026-10-27T00:00:00Z'});
   if(path.endsWith('/current_post_items'))return Response.json([]);
   if(path.endsWith('/post_comments'))return Response.json(url.searchParams.has('or')?[]:[{id:'comment',author:'user',body:'photo 20 was cheesecake',created_at:'2026-10-27T00:00:00Z'}]);
   if(path.endsWith('/jobs'))return Response.json(init?.method==='PATCH'?{id:'job'}:[]);
   if(path.endsWith('/post_media'))return Response.json(url.searchParams.has('not_eaten')?photos:photos.map(({id,position})=>({id,position})));
   if(path.includes('/storage/')){downloads.push(path.split('/').pop());return new Response(new Uint8Array([1]),{headers:{'Content-Type':'image/jpeg'}});}
   throw Error(`Unexpected fixture path: ${path}`);
  }}});
  await assert.rejects(correct(db,{id:'job',post_id:'post',payload:{}}));
  assert.deepEqual(downloads,['20.jpg','1.jpg','2.jpg','3.jpg','4.jpg','5.jpg','6.jpg','7.jpg']);
 }finally{globalThis.fetch=saved;if(key===undefined)delete process.env.MODEL_API_KEY;else process.env.MODEL_API_KEY=key;}
});

test('a reply to a photo question asked before a completed attachment is read with the questioned photos, not the stale base', async () => {
 const saved=globalThis.fetch,key=process.env.MODEL_API_KEY;process.env.MODEL_API_KEY='fixture';
 const photos=Array.from({length:6},(_,i)=>({id:'m'+(i+1),position:i,storage_path:`owner/post/${i+1}.jpg`}));
 const question={id:'qjob',created_at:'2026-12-13T10:00:00Z',payload:{correction_applied:true,correction_sequence:1,needs_input_question:true,question_photo_ids:['m5'],question_comment_id:'q',question_food_base:{rows:[],food_photo_ids:['m1','m2','m3','m4','m5']},correction_pending_ids:[]}};
 const attachment={id:'ajob',created_at:'2026-12-13T10:01:00Z',payload:{correction_applied:true,correction_sequence:2,attachment_photo_id:'m6',attachment_position:5,correction_pending_ids:[]}};
 const thread=[{id:'q',author:'model',body:'Is photo 5 the same bowl?',created_at:'2026-12-13T10:00:01Z'},{id:'r',author:'user',body:'yes, same bowl',created_at:'2026-12-13T10:02:00Z'}];
 const downloads=[],patches=[];
 try{
  globalThis.fetch=async(_input,init)=>JSON.parse(init.body).input?Response.json({error:{message:'fixture stop'}},{status:400}):Response.json([]);
  const db=createClient('http://127.0.0.1:1','fixture',{global:{fetch:async(input,init)=>{
   const url=new URL(input),path=url.pathname;
   if(path.endsWith('/posts'))return Response.json({user_id:'owner',analysis_initialized_at:'2026-10-27T00:00:00Z'});
   if(path.endsWith('/current_post_items'))return Response.json([]);
   if(path.endsWith('/post_comments'))return Response.json(url.searchParams.has('or')?[]:thread);
   if(path.endsWith('/jobs')){if(init?.method==='PATCH'){patches.push(JSON.parse(init.body));return Response.json({id:'job'});}return Response.json(url.searchParams.has('or')?[]:[question,attachment]);}
   if(path.endsWith('/post_media'))return Response.json(url.searchParams.has('not_eaten')||url.searchParams.has('id')?photos.filter(p=>!url.searchParams.get('id')||url.searchParams.get('id').includes(p.id)):photos.map(({id,position})=>({id,position})));
   if(path.includes('/storage/')){downloads.push(path.split('/').pop());return new Response(new Uint8Array([1]),{headers:{'Content-Type':'image/jpeg'}});}
   throw Error(`Unexpected fixture path: ${path}`);
  }}});
  await assert.rejects(correct(db,{id:'job',post_id:'post',payload:{}}));
  const prepared=patches.find(patch=>patch.payload?.correction_pending_ids)?.payload;
  assert.deepEqual(prepared.correction_pending_ids,['r']);
  assert.deepEqual(prepared.question_photo_ids,['m5'],'the reply carries the questioned photos');
  assert.equal(prepared.photo_question_job_id,undefined,'no answer against the stale question base');
  assert.deepEqual(downloads,['5.jpg']);
 }finally{globalThis.fetch=saved;if(key===undefined)delete process.env.MODEL_API_KEY;else process.env.MODEL_API_KEY=key;}
});

test('an attachment job leaves a reply to an open photo question for the reply job', async () => {
 const saved=globalThis.fetch,key=process.env.MODEL_API_KEY;process.env.MODEL_API_KEY='fixture';
 const photos=Array.from({length:6},(_,i)=>({id:'m'+(i+1),position:i,storage_path:`owner/post/${i+1}.jpg`}));
 const question={id:'qjob',created_at:'2026-12-13T10:00:00Z',payload:{correction_applied:true,correction_sequence:1,needs_input_question:true,question_photo_ids:['m5'],question_comment_id:'q',question_food_base:{rows:[],food_photo_ids:['m1','m2','m3','m4','m5']},correction_pending_ids:[]}};
 const attachment={id:'ajob',created_at:'2026-12-13T10:01:00Z',payload:{correction_applied:true,correction_sequence:2,attachment_photo_id:'m6',attachment_position:5,correction_pending_ids:[]}};
 const thread=[{id:'q',author:'model',body:'Is photo 5 the same bowl?',created_at:'2026-12-13T10:00:01Z'},{id:'r',author:'user',body:'yes, same bowl',created_at:'2026-12-13T10:02:00Z'}];
 const downloads=[],patches=[];
 try{
  globalThis.fetch=async(_input,init)=>JSON.parse(init.body).input?Response.json({error:{message:'fixture stop'}},{status:400}):Response.json([]);
  const db=createClient('http://127.0.0.1:1','fixture',{global:{fetch:async(input,init)=>{
   const url=new URL(input),path=url.pathname;
   if(path.endsWith('/posts'))return Response.json({user_id:'owner',analysis_initialized_at:'2026-10-27T00:00:00Z'});
   if(path.endsWith('/current_post_items'))return Response.json([]);
   if(path.endsWith('/post_comments'))return Response.json(url.searchParams.has('or')?[]:thread);
   if(path.endsWith('/jobs')){if(init?.method==='PATCH'){patches.push(JSON.parse(init.body));return Response.json({id:'job'});}return Response.json(url.searchParams.has('or')?[]:[question]);}
   if(path.endsWith('/post_media'))return Response.json(url.searchParams.has('not_eaten')||url.searchParams.has('id')?photos.filter(p=>!url.searchParams.get('id')||url.searchParams.get('id').includes(p.id)):photos.map(({id,position})=>({id,position})));
   if(path.includes('/storage/')){downloads.push(path.split('/').pop());return new Response(new Uint8Array([1]),{headers:{'Content-Type':'image/jpeg'}});}
   throw Error(`Unexpected fixture path: ${path}`);
  }}});
  await assert.rejects(correct(db,{id:'job',post_id:'post',payload:{photo_added:true,attachment_photo_id:'m6',added_media_id:'m6',attachment_position:5,photo_cutoff_at:'2026-12-13T10:03:00Z'}}));
  const prepared=patches.find(patch=>patch.payload?.correction_pending_ids)?.payload;
  assert.deepEqual(prepared.correction_pending_ids,[],'the reply is left for its own job');
  assert.equal(prepared.question_photo_ids,undefined);
 }finally{globalThis.fetch=saved;if(key===undefined)delete process.env.MODEL_API_KEY;else process.env.MODEL_API_KEY=key;}
});
