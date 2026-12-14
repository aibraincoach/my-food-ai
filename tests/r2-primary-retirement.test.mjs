import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {retireR2PrimaryBatch,sweepR2PrimaryBatch,retirementSizeClass} from '../src/lib/media/store/retire-primary.ts';
const path='owner/post/0.jpg',body=new TextEncoder().encode('photo');
function fixture({referenced=true,protected:protect=false,r2='photo',certified=true}={}){
 const row={path,version:'v1',size:'5',mimetype:'image/jpeg',cacheControl:'no-cache',referenced,protected:protect};
 const stored=new Map([[path,row]]),records=[];let removes=0;
 const deps={clearRetries:async()=>{},certificate:async()=>certified?{bytes:5,sha256:createHash('sha256').update(body).digest('hex')}:null,inspect:async paths=>paths.flatMap(p=>stored.has(p)?[{...stored.get(p)}]:[]),signal:new AbortController().signal,record:async r=>records.push(r),
  source:{principal:{kind:'service'},get:async()=>({data:new Response(body),error:null}),remove:async paths=>{removes++;paths.forEach(p=>stored.delete(p));return{data:null,error:null};}},
  destination:{principal:{kind:'service'},get:async()=>r2===null?{data:null,error:{kind:'missing'}}:{data:new Response(r2),error:null},remove:async()=>assert.fail('R2 must never be removed')}};
 return{deps,stored,records,get removes(){return removes;}};
}
test('a referenced primary object is deleted only after an equal R2 hash and a generation recheck',async()=>{
 const f=fixture();assert.deepEqual(await retireR2PrimaryBatch([path],f.deps),{removed:1,protected:0,alreadyGone:0,uncertified:0});assert.equal(f.stored.size,0);assert.deepEqual(f.records.map(r=>r.state),['retiring','removed']);
 assert.equal((await retireR2PrimaryBatch([path],f.deps)).alreadyGone,1);assert.equal(f.removes,1);
});
for(const r2 of [null,'other'])test('missing or different referenced R2 bytes preserve the primary: '+r2,async()=>{
 const f=fixture({r2});await assert.rejects(retireR2PrimaryBatch([path],f.deps),/not verified/);assert.equal(f.removes,0);assert.equal(f.stored.size,1);
});
test('live drafts and uncertified unreferenced objects remain on primary',async()=>{
 const draft=fixture({protected:true,r2:null});assert.equal((await retireR2PrimaryBatch([path],draft.deps)).protected,1);assert.equal(draft.removes,0);
 const orphan=fixture({referenced:false,r2:null,certified:false});assert.equal((await retireR2PrimaryBatch([path],orphan.deps)).uncertified,1);assert.equal(orphan.removes,0);assert.equal(orphan.records[0].state,'uncertified');
});
for(const key of ['version','referenced','protected'])test('changed '+key+' refuses the whole deletion batch',async()=>{
 const f=fixture();let reads=0;const read=f.deps.inspect;f.deps.inspect=async paths=>{const rows=await read(paths);if(++reads===2)rows[0][key]=key==='version'?'v2':!rows[0][key];return rows;};
 await assert.rejects(retireR2PrimaryBatch([path],f.deps),/changed/);assert.equal(f.removes,0);
});
test('path and chunk bounds refuse before storage access',async()=>{
 const f=fixture();f.deps.inspect=()=>assert.fail('no inspection on invalid input');
 for(const paths of [[path,path],['owner/../bad'],Array.from({length:26},(_,i)=>`owner/post/${i}.jpg`)])await assert.rejects(retireR2PrimaryBatch(paths,f.deps));
});

test('unreferenced certified objects still require matching R2 bytes',async()=>{const f=fixture({referenced:false,r2:null});await assert.rejects(retireR2PrimaryBatch([path],f.deps),/not verified/);assert.equal(f.removes,0);});

test('one damaged retry is recorded while a good unrelated path retires',async()=>{
 const f=fixture(),bad='owner/post/bad.jpg',failures=[];f.stored.set(bad,{...f.stored.get(path),path:bad});
 const get=f.deps.destination.get;f.deps.destination.get=async p=>p===bad?{data:new Response('other'),error:null}:get(p);
 const result=await sweepR2PrimaryBatch([bad,path],{...f.deps,failRetry:async(p,e)=>failures.push({path:p,error:e})});
 assert.deepEqual(result,{removed:1,failed:1});assert.equal(failures[0].path,bad);assert.match(failures[0].error,/not verified/);assert.ok(f.stored.has(bad));assert.equal(f.stored.has(path),false);
});

test('an R2 outage stops the sweep without consuming attempts',async()=>{
 const f=fixture(),failures=[];f.deps.destination.get=async()=>({data:null,error:{kind:'failed',statusCode:'503'}});
 const result=await sweepR2PrimaryBatch([path],{...f.deps,failRetry:async(...args)=>failures.push(args)});
 assert.deepEqual(result,{removed:0,failed:0});assert.deepEqual(failures,[]);assert.equal(f.removes,0);
});

test('dry-run admission excludes unknown and unsupported sizes from eligible objects',()=>{
 for(const size of [null,'unknown','1.5','9007199254740992'])assert.equal(retirementSizeClass(size),'unknown-size');
 for(const size of ['0',String(21*1024*1024)])assert.equal(retirementSizeClass(size),'unsupported-size');
 assert.equal(retirementSizeClass('5'),'eligible');
});

test('a null-size poison row consumes one attempt while a good row retires',async()=>{
 const f=fixture(),bad='owner/post/unknown.jpg',failures=[];f.stored.set(bad,{...f.stored.get(path),path:bad,size:null});
 const result=await sweepR2PrimaryBatch([bad,path],{...f.deps,failRetry:async(p,error)=>failures.push({path:p,error})});
 assert.deepEqual(result,{removed:1,failed:1});assert.equal(failures[0].path,bad);assert.match(failures[0].error,/Unsupported/);assert.ok(f.stored.has(bad));assert.equal(f.stored.has(path),false);
});

for(const kind of ['missing','failed'])test('source '+kind+' is '+(kind==='missing'?'per-path integrity':'a transient batch stop'),async()=>{
 const f=fixture(),bad='owner/post/unreadable.jpg',failures=[];f.stored.set(bad,{...f.stored.get(path),path:bad});
 const get=f.deps.source.get;f.deps.source.get=async p=>p===bad?{data:null,error:{kind}}:get(p);
 const result=await sweepR2PrimaryBatch([bad,path],{...f.deps,failRetry:async(p,e)=>failures.push({path:p,error:e})});
 assert.equal(result.removed,kind==='missing'?1:0);assert.equal(failures.length,kind==='missing'?1:0);assert.ok(f.stored.has(bad));
});
