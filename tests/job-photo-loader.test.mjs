import test from 'node:test';
import assert from 'node:assert/strict';
import {loadPhoto,withJobPhotos} from '../src/lib/pipeline/photo-loader.ts';
test('one download per distinct photo across concurrent stages, with a fresh scope per job',async()=>{
 const calls=[];const db={storage:{from(bucket){assert.equal(bucket,'media');return{download:async path=>{calls.push(path);await new Promise(r=>setTimeout(r,5));return{data:new Blob([path]),error:null};}};}}};
 await withJobPhotos(async()=>{const [a,b]=await Promise.all([loadPhoto(db,'owner/post/0.jpg'),loadPhoto(db,'owner/post/0.jpg')]);assert.equal(a,b);await loadPhoto(db,'owner/post/1.jpg');await loadPhoto(db,'owner/post/0.jpg');});
 assert.deepEqual(calls,['owner/post/0.jpg','owner/post/1.jpg']);await withJobPhotos(()=>loadPhoto(db,'owner/post/0.jpg'));assert.equal(calls.length,3);
});
test('failed reads are not repeated in a job, and excessive inputs fail visibly',async()=>{
 let calls=0;const db={storage:{from:()=>({download:async()=>{calls++;return{data:null,error:{message:'not found'}};}})}};
 await withJobPhotos(async()=>{assert.equal((await loadPhoto(db,'owner/post/missing.jpg')).error.message,'not found');await loadPhoto(db,'owner/post/missing.jpg');assert.equal(calls,1);for(let n=0;n<15;n++)await loadPhoto(db,'owner/post/photo'+n+'.jpg');assert.throws(()=>loadPhoto(db,'owner/post/extra.jpg'),/bounded photo loader/);});
 const large={storage:{from:()=>({download:async()=>({data:{size:21*1024*1024},error:null})})}};await assert.rejects(withJobPhotos(()=>loadPhoto(large,'owner/post/large.jpg')),/upload size/);
});

test('a worker can release completed photo batches without retaining 100 originals',async()=>{
 const {releaseLoadedPhotos}=await import('../src/lib/pipeline/photo-loader.ts');
 let calls=0;
 const db={storage:{from:()=>({download:async()=>{calls++;return {data:new Blob([new Uint8Array(1)]),error:null};}})}};
 await withJobPhotos(async()=>{
  for(let offset=0;offset<100;offset+=8){
   for(let i=offset;i<Math.min(100,offset+8);i++){
    assert.ok((await loadPhoto(db,`owner/post/${i}.jpg`)).data);
   }
   await releaseLoadedPhotos();
  }
 });
 assert.equal(calls,100);
});
