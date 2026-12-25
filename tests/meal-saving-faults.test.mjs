// Faults that lost, skipped or changed a saved meal (#1945, #1948, #1951, #1957, #1970, #1971, #1992).
import {acknowledgedAudienceNotice} from './fixtures/acknowledged-audience-notice.mjs';
import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import webpush from 'web-push';
import {logMeal} from '../src/lib/posts/saved.ts';
import {SAVE_REQUEST_LIMIT_MS} from '../src/lib/media/pack-photo-upload.ts';
import {UploadManager} from '../src/lib/posts/upload-manager.ts';
import {PostUploadDraft} from '../src/lib/posts/create.ts';
import {attachPostPhoto} from '../src/lib/posts/attach-photo.ts';
import {repairSavedCopy} from '../src/lib/posts/saved-copy-repair.ts';
import {markReady} from '../src/lib/pipeline/persist.ts';
const pause=()=>new Promise(resolve=>setImmediate(resolve));
async function settle(turns=30){for(let i=0;i<turns;i++)await pause();}
const draft=()=>({setProgress(){},setSnapshotListener(){},restore(){},retainFiles(){},snapshot:async()=>null,stage:async()=>{},submit:async()=>{throw Error('not used');}});
const quota=()=>new DOMException('Quota exceeded','QuotaExceededError');
function store(){const rows=new Map(),s={rows,fail:false,all:async()=>[...rows.values()],allIntents:async()=>[],putIntent:async()=>{},removeIntent:async()=>{},remove:async id=>rows.delete(id),clear:async()=>rows.clear(),put:async row=>{if(s.fail)throw quota();rows.set(row.operationId,structuredClone(row));}};return s;}
async function queue(request){const db=store(),methods=[];const manager=new UploadManager(db,draft,async()=>{},async(url,options)=>{methods.push(options.method);return request(options);},undefined,undefined,undefined,acknowledgedAudienceNotice);await manager.initialize('owner');return{db,methods,manager};}
const offline=()=>Response.json({error:'Offline'},{status:503});

test('#1951 a saved drink with no matching item never touches the only food',async()=>{
 const calls=[],snapshot={version:'v',eaten_at:'2026-01-01T00:00:00Z',servings:1,items:[{id:'rice',name:'Rice',nutrition:{micronutrients:[]}}]};
 const admin={rpc:async(name,args)=>{calls.push({name,args});return{data:name==='saved_copy_repair_snapshot'?snapshot:args.p_rows!==null,error:null};}};
 await repairSavedCopy(admin,'post','owner',[{label:'Mystery brew',ml:240}]);
 const writes=calls.filter(call=>call.name==='repair_saved_copy'&&call.args.p_rows!==null);
 assert.equal(writes.length,1);assert.deepEqual(writes[0].args.p_rows,[]);
 // SQL refuses unequal lengths, and the first probe must carry the same intent as the write.
 for(const call of calls.filter(call=>call.name==='repair_saved_copy'))assert.deepEqual(call.args.p_intent,[]);
});

for(const kind of ['drink','food'])test(`#1948 a ${kind} discard that could not be stored deletes nothing when the phone is back online`,async()=>{
 const {db,methods,manager}=await queue(async()=>offline());
 const id=kind==='drink'?await manager.postDrink({tile:0,ml:300,eaten_at:'2026-11-03T12:00:00Z'},'Water'):await manager.postFood({fdc_id:1,query:'x',eaten_at:'2026-11-03T12:00:00Z'},'Food');
 await settle();assert.equal(manager.list()[0].state,'failed');
 db.fail=true;await (kind==='drink'?manager.discardDrink(id):manager.discardFood(id));
 db.fail=false;methods.length=0;manager.online();await settle();
 assert.ok(!methods.includes('DELETE'),'the person was told it was not removed');
});

test('#1957 Discard works after storage recovers (a food with a photo)',async()=>{
 const {db,methods,manager}=await queue(async options=>options.method==='DELETE'?Response.json({}):offline());
 const id=await manager.postFood({fdc_id:1,query:'x',eaten_at:'2026-11-03T12:00:00Z'},'Food',[new File(['photo'],'p.jpg',{type:'image/jpeg'})]);
 await settle();db.fail=true;await manager.discardFood(id);db.fail=false;methods.length=0;
 await manager.discardFood(id);await settle();
 assert.deepEqual(methods,['DELETE']);assert.equal(manager.list().length,0);
});

test('#1970 publishing that takes 60 seconds ends as posted, with one publish call',async t=>{
 const id='11111111-1111-4111-8111-111111111111';let publishes=0;
 const request=(url,init)=>{
  if(init.method==='POST')return Promise.resolve(Response.json({postId:id,uploads:[]}));
  publishes++;return new Promise((resolve,reject)=>{setTimeout(()=>resolve(Response.json({ok:true})),60_000);init.signal.addEventListener('abort',()=>reject(init.signal.reason));});
 };
 t.mock.timers.enable({apis:['setTimeout']});
 const result=new PostUploadDraft(undefined,request,async()=>false,()=>id).submit('Rice',[],null,null,'text').then(value=>({value}),error=>({error}));
 await settle();assert.equal(publishes,1);t.mock.timers.tick(60_000);
 const ended=await result;assert.equal(ended.error?.name,undefined);assert.equal(ended.value.postId,id);assert.equal(publishes,1);
});

for(const [place,prepared]of[['already attached',{media_id:'media',target_path:'owner/post/1.jpg'}],['finished by another request',{id:'a',cleanup_job_id:'j',target_path:'owner/post/1.jpg'}]])
 test(`#1971 a clean-up failure still reports the saved photo: ${place}`,async()=>{
  const before=process.env.MEDIA_WRITE_MODE,log=console.error;process.env.MEDIA_WRITE_MODE='r2-only';console.error=()=>{};let removes=0;
  const row={select:()=>row,eq:()=>row,maybeSingle:async()=>({data:{status:'done',run_after:'2000-01-01T00:00:00Z'},error:null})};
  const admin={from:()=>row,rpc:async name=>({data:name==='prepare_post_photo_attachment'?prepared:'media',error:null}),storage:{from:()=>({remove:async()=>{removes++;return{data:null,error:{message:'storage down'}};}})}};
  try{assert.deepEqual(await attachPostPhoto(admin,'post','owner',{path:'owner/stage/0.jpg',width:1,height:1},false),{mediaId:'media'});assert.equal(removes,1);}
  finally{console.error=log;if(before===undefined)delete process.env.MEDIA_WRITE_MODE;else process.env.MEDIA_WRITE_MODE=before;}
 });

test('#1945 a meal is ready and its notification goes out when the Log again copy cannot be saved',async()=>{
 const log=console.error;console.error=()=>{};let saves=0,suggested=0;const read=[];
 const admin={from(table){read.push(table);const q={select:()=>q,eq:()=>q,is:()=>q,in:()=>q,order:()=>q,limit:()=>q,maybeSingle:async()=>({data:null,error:null}),then:resolve=>Promise.resolve({data:[],error:null}).then(resolve)};return q;},
  rpc:async name=>{if(name==='mark_post_ready')return{data:true,error:null};if(name==='save_ready_meal'){saves++;return{data:null,error:{message:'down'},status:503};}return{data:null,error:null};}};
 try{assert.equal(await markReady('post',admin,'job',{notify:false,deferSuggest:()=>{suggested++;}}),true);}finally{console.error=log;}
 assert.equal(saves,3);assert.equal(suggested,1);
});

for(const kind of ['drink','food'])test(`#1948 a double tap on discard for a ${kind} that can't be stored deletes and publishes nothing; the next one works`,async()=>{
 let online=false;const {db,methods,manager}=await queue(async()=>online?Response.json({post_id:'p'}):offline());
 const id=kind==='drink'?await manager.postDrink({preset:'coffee',eaten_at:'2026-01-01T00:00:00Z'},'Coffee'):await manager.postFood({gtin:'1',amount:1,unit:'g',eaten_at:'2026-01-01T00:00:00Z'},'Food');
 await settle();methods.length=0;db.fail=true;const discard=()=>kind==='drink'?manager.discardDrink(id):manager.discardFood(id);
 await Promise.all([discard(),discard()]);await settle();
 assert.deepEqual(methods,[]);assert.equal(manager.list()[0].state,'failed');
 db.fail=false;manager.online();await settle();assert.ok(!methods.includes('DELETE'),'the person was told it was not removed');methods.length=0;
 online=true;await discard();await settle();assert.deepEqual(methods,['DELETE']);assert.deepEqual(manager.list(),[]);
});

test('#1948 a discard still being saved when the meal goes out holds it back, and a failed save sends nothing',async()=>{
 let release;const db=store(),methods=[],put=db.put;let hold=false;
 db.put=async row=>{if(hold&&row.cancelRequested){await new Promise(resolve=>{release=resolve;});throw quota();}return put(row);};
 let open;const gate=new Promise(resolve=>{open=resolve;});
 const manager=new UploadManager(db,draft,async()=>{},async(_url,options)=>{methods.push(options.method);return Response.json({post_id:'p'});},undefined,undefined,undefined,()=>gate);
 await manager.initialize('owner');const id=await manager.postDrink({preset:'coffee',eaten_at:'2026-01-01T00:00:00Z'},'Coffee');await settle();
 hold=true;const discarded=manager.discardDrink(id);await settle();open();await settle();assert.deepEqual(methods,[]);
 release();await discarded;await settle();assert.deepEqual(methods,[]);assert.equal(manager.list()[0].state,'failed');
});

for(const saved of [false,true])test(`#1948 a discard while the meal is about to go out ${saved?'removes it':'that cannot be stored sends nothing'}`,async()=>{
 let open;const gate=new Promise(resolve=>{open=resolve;}),db=store(),methods=[];
 const manager=new UploadManager(db,draft,async()=>{},async(_url,options)=>{methods.push(options.method);return Response.json({post_id:'p'});},undefined,undefined,undefined,(_audience,signal)=>new Promise((resolve,reject)=>{void gate.then(resolve);signal.addEventListener('abort',()=>reject(signal.reason));}));
 await manager.initialize('owner');const id=await manager.postDrink({preset:'coffee',eaten_at:'2026-01-01T00:00:00Z'},'Coffee');await settle();
 db.fail=!saved;await manager.discardDrink(id);open();await settle();assert.deepEqual(methods,saved?['DELETE']:[]);assert.equal(manager.list().length,saved?0:1);
});

// Once discard is pressed nothing may publish the meal, whatever fails or is tried again.
const DISCARDS={
 drink:{add:m=>m.postDrink({preset:'coffee',eaten_at:'2026-01-01T00:00:00Z'},'Coffee'),discard:(m,id)=>m.discardDrink(id),after:['DELETE']},
 'copied meal':{add:m=>m.postCopy({kind:'saved',id:'meal',eatenAt:'2026-01-01T00:00:00Z'},'Copy'),discard:(m,id)=>m.discardCopy(id),after:['DELETE']},
 'food picked in search':{add:m=>m.postFood({fdc_id:1,query:'x',eaten_at:'2026-01-01T00:00:00Z'},'Food'),discard:(m,id)=>m.discardFood(id),after:['DELETE']},
 'food with its photo already sent':{add:m=>m.postFood({fdc_id:1,query:'x',eaten_at:'2026-01-01T00:00:00Z',photo:{path:'owner/a/0.jpg',width:1,height:1}},'Food'),discard:(m,id)=>m.discardFood(id),after:['DELETE']},
 'typed meal':{add:m=>m.postCaption('two eggs','2026-01-01T00:00:00Z'),discard:(m,id)=>m.remove(id).catch(()=>{}),after:[]},
 'photo meal':{add:async m=>{const id=m.stage([new File(['photo'],'p.jpg',{type:'image/jpeg'})],{caption:'',eatenAt:null,location:null,options:{}});await settle();await m.post(id);return id;},discard:(m,id)=>m.remove(id).catch(()=>{}),after:[]},
};
for(const [kind,{add,discard,after}] of Object.entries(DISCARDS))test(`#1948 a discarded ${kind} is never published after its removal could not be kept: back online, then Try again`,async()=>{
 const db=store(),sent=[];let up=false;
 const send=method=>{sent.push(method);return up;};
 const removeRow=db.remove;db.remove=async id=>{if(db.fail)throw quota();return removeRow(id);};
 const manager=new UploadManager(db,()=>({...draft(),submit:async()=>{if(!send('POST'))throw Error('offline');return{postId:'p'};}}),async()=>{},async(_url,options)=>send(options.method)?Response.json({post_id:'p'}):offline(),undefined,undefined,undefined,acknowledgedAudienceNotice);
 await manager.initialize('owner');const id=await add(manager);await settle(80);
 assert.ok(sent.includes('POST'),'the first try went out and failed');assert.equal(manager.list()[0].state,'failed');sent.length=0;
 db.fail=true;await discard(manager,id);await settle();
 assert.equal(manager.list()[0].state,'failed');assert.equal(manager.list()[0].failure.code,'removalStorageFailed','the person is told');
 up=true;manager.online();await settle(80);assert.deepEqual(sent,[],'coming back online');
 manager.retry(id);await settle(80);assert.deepEqual(sent,[],'Try again while storage still fails');
 db.fail=false;manager.online();await settle(80);assert.deepEqual(sent,[],'online again');
 manager.retry(id);await settle(80);assert.deepEqual(sent,after,'Try again removes it');assert.deepEqual(manager.list(),[]);assert.equal(db.rows.size,0);
});

test('#1951 a saved meal that is missing or not yours answers 404; a failed read stays retryable',async()=>{
 const reader=result=>{const q={select:()=>q,eq:()=>q,maybeSingle:async()=>result};return{from:()=>q};};
 const log=result=>logMeal({},reader(result),'saved',new Date().toISOString(),true,'UTC','operation','owner','en');
 await assert.rejects(log({data:null,error:null}),error=>error.status===404&&error.failure.code==='route_6798c08ac231');
 await assert.rejects(log({data:null,error:{message:'down'}}),error=>error.status===undefined&&error.failure.code!=='route_6798c08ac231');
});

test('#1970 publishing and adding a photo wait as long as their routes may take',()=>{
 for(const route of ['src/app/api/posts/route.ts','src/app/api/posts/[id]/media/route.ts']){
  const seconds=Number(fs.readFileSync(new URL('../'+route,import.meta.url),'utf8').match(/export const maxDuration\s*=\s*(\d+)/)[1]);
  assert.equal(SAVE_REQUEST_LIMIT_MS,seconds*1000,route);
 }
});

test('#1970 adding a photo that takes 60 seconds is kept, with one request',async t=>{
 let calls=0;const db=store(),photo={path:'owner/stage/0.jpg',width:1,height:1};
 const request=(url,init)=>{assert.equal(url,'/api/posts/meal/media');calls++;return new Promise((resolve,reject)=>{setTimeout(()=>resolve(Response.json({post_id:'meal'})),60_000);init.signal.addEventListener('abort',()=>reject(init.signal.reason));});};
 db.rows.set('op',{operationId:'op',ownerId:'owner',createdAt:Date.now(),reservedAt:Date.now(),caption:'',eatenAt:null,location:null,options:{},files:[new File(['photo'],'p.jpg',{type:'image/jpeg'})],snapshot:null,posted:true,state:'uploading',sent:0,total:0,attachment:{postId:'meal',notEaten:false},attachmentPhoto:photo});
 t.mock.timers.enable({apis:['setTimeout']});
 const m=new UploadManager(db,draft,async()=>{},request,undefined,undefined,async()=>{},acknowledgedAudienceNotice);
 await m.initialize('owner');await settle();assert.equal(calls,1);t.mock.timers.tick(60_000);await settle();
 assert.equal(calls,1);assert.ok(m.list().every(entry=>entry.state!=='failed'));
});

test('#1971 a clean-up failure still reports the saved photo: the ordinary path',async()=>{
 const before=process.env.MEDIA_WRITE_MODE,log=console.error;process.env.MEDIA_WRITE_MODE='supabase';console.error=()=>{};let removes=0;
 const row={select:()=>row,eq:()=>row,maybeSingle:async()=>({data:{status:'queued',run_after:'2999-01-01T00:00:00Z'},error:null})};
 const bucket={copy:async()=>({data:{},error:null}),remove:async()=>{removes++;return{data:null,error:{message:'storage down'}};}};
 const admin={from:()=>row,rpc:async name=>{
  if(name==='prepare_post_photo_attachment')return{data:{id:'a',cleanup_job_id:'j',target_path:'owner/post/1.jpg'},error:null};
  process.env.MEDIA_WRITE_MODE='r2-only'; // the copy above needs no second store; the clean-up below runs as in production
  return{data:'media',error:null};},storage:{from:()=>bucket}};
 try{assert.deepEqual(await attachPostPhoto(admin,'post','owner',{path:'owner/stage/0.jpg',width:1,height:1},false),{mediaId:'media'});assert.equal(removes,1);}
 finally{console.error=log;if(before===undefined)delete process.env.MEDIA_WRITE_MODE;else process.env.MEDIA_WRITE_MODE=before;}
});

for(const failures of [1,3])test(`#1945 one notification goes out when saving for Log again fails ${failures} time${failures===1?'':'s'}`,async t=>{
 const keys={NEXT_PUBLIC_VAPID_PUBLIC_KEY:'p',VAPID_PRIVATE_KEY:'k',VAPID_SUBJECT:'mailto:test@example.com'},before=Object.fromEntries(Object.keys(keys).map(key=>[key,process.env[key]]));Object.assign(process.env,keys);
 t.mock.method(console,'error',()=>{});const sent=t.mock.method(webpush,'sendNotification',async()=>({statusCode:201}));let saves=0;
 const one={posts:{user_id:'u',status:'ready',author_locale:'en',caption:'Rice'}},many={push_subscriptions:[{id:'s',endpoint:'https://fcm.googleapis.com/1',keys:{p256dh:'a'.repeat(87),auth:'a'.repeat(22)}}]};
 const admin={from(table){const q={select:()=>q,eq:()=>q,is:()=>q,in:()=>q,order:()=>q,limit:()=>q,maybeSingle:async()=>({data:one[table]??null,error:null}),then:resolve=>Promise.resolve({data:many[table]??[],error:null}).then(resolve)};return q;},
  rpc:async name=>{if(name==='mark_post_ready')return{data:true,error:null};if(name==='save_ready_meal')return ++saves<=failures?{data:null,error:{message:'down'}}:{data:null,error:null};return{data:null,error:null};}};
 try{assert.equal(await markReady('post',admin,'job',{deferSuggest:()=>{}}),true);}
 finally{for(const [key,value] of Object.entries(before))if(value===undefined)delete process.env[key];else process.env[key]=value;}
 assert.equal(sent.mock.callCount(),1);assert.equal(saves,failures===1?2:3);
});

test('#1866 a staged photo whose removal could not be kept is not reused for a food picked in search',async()=>{
 const {db,manager}=await queue(async()=>Response.json({post_id:'p'})),file=new File(['photo'],'p.jpg',{type:'image/jpeg'});
 const staged=manager.stage([file],{caption:'',eatenAt:null,location:null,options:{}});await settle();
 const remove=db.remove;db.remove=async()=>{throw quota();};await manager.remove(staged).catch(()=>{});db.remove=remove;
 const id=await manager.postFood({fdc_id:1,query:'x',eaten_at:'2026-01-01T00:00:00Z',photo:{path:'owner/a/0.jpg',width:1,height:1}},'Food',[file],staged);await settle();
 assert.notEqual(id,staged);assert.ok(!manager.list().some(entry=>entry.operationId===id&&entry.state==='uploading'),'the new meal went out');
});

test('#1866 two typed meals in one sitting are two meals, each with its own id',async()=>{
 const posts=[];
 const request=async(url,init)=>{const body=init?.body?JSON.parse(init.body):{};if(init?.method==='POST'){posts.push(body);return Response.json({postId:body.operation_id,uploads:[]});}return Response.json({ok:true});};
 const manager=new UploadManager(store(),()=>new PostUploadDraft(undefined,request,async()=>false),async()=>{},request,()=>'owner',undefined,undefined,acknowledgedAudienceNotice);
 await manager.initialize('owner');const ids=[];
 for(const caption of ['two eggs','a pear']){assert.equal(manager.newest(),null,'a sent meal is never offered again');const id=manager.stage([],{caption,eatenAt:null,location:null,options:{}},undefined);ids.push(id);assert.equal(await manager.post(id),true);await settle();}
 assert.notEqual(ids[0],ids[1]);assert.deepEqual([...new Set(posts.map(body=>body.caption))],['two eggs','a pear']);
 assert.equal(posts.length,2);assert.ok(posts[0].operation_id);assert.notEqual(posts[0].operation_id,posts[1].operation_id);assert.deepEqual(manager.list().filter(entry=>entry.state!=='uploaded'),[]);
});

test('#1866 an upload names its meal only after the server has it and the stored copy is gone',async()=>{
 let answer;const {db,manager}=await queue(()=>new Promise(resolve=>{answer=resolve;}));
 const id=await manager.postFood({fdc_id:1,query:'x',eaten_at:'2026-01-01T00:00:00Z'},'Food');await settle();
 assert.equal(manager.list()[0].postId,undefined);assert.ok(db.rows.has(id),'still kept on the phone');
 answer(Response.json({post_id:'meal'}));await settle();assert.equal(manager.list()[0].postId,'meal');assert.equal(db.rows.has(id),false);
});
test('a discarded draft whose removal could not be kept is neither offered again nor filled again',async()=>{
 const db=store(),fields={caption:'',eatenAt:null,location:null,options:{}},file=new File(['photo'],'p.jpg',{type:'image/jpeg'});
 const removeRow=db.remove;db.remove=async id=>{if(db.fail)throw quota();return removeRow(id);};
 const manager=new UploadManager(db,draft,async()=>{},async()=>Response.json({post_id:'p'}),undefined,undefined,undefined,acknowledgedAudienceNotice);
 await manager.initialize('owner');const id=manager.stage([file],fields);await settle();
 db.fail=true;await manager.remove(id).catch(()=>{});await settle();
 assert.equal(manager.newest(),null);db.fail=false;
 const next=manager.stage([file],fields,id);assert.notEqual(next,id,'a new draft, not the discarded one');assert.equal(manager.newest().operationId,next);
});
