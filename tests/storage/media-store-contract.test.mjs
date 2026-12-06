// Explicit disposable local S3 integration. Never discovered by the root gate.
import test,{before,after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {S3Client,CreateBucketCommand,DeleteBucketCommand,DeleteObjectsCommand,HeadObjectCommand,GetObjectCommand} from '@aws-sdk/client-s3';
import {getSignedUrl} from '@aws-sdk/s3-request-presigner';
import {createS3MediaStore} from '../../src/lib/media/store/s3-server.ts';

const endpoint=process.env.MFA_S3_TEST_URL;
assert.equal(process.env.MFA_S3_DISPOSABLE,'1');
assert.ok(endpoint&&['127.0.0.1','localhost','[::1]'].includes(new URL(endpoint).hostname),'Disposable loopback only');
const credentials={accessKeyId:process.env.MFA_S3_TEST_ACCESS,secretAccessKey:process.env.MFA_S3_TEST_SECRET};
assert.ok(credentials.accessKeyId&&credentials.secretAccessKey);
const bucket='mfa-contract-'+randomUUID();
const config={mode:'local',endpoint,bucket,credentials};
const admin=new S3Client({region:'us-east-1',endpoint,forcePathStyle:true,credentials,maxAttempts:1,requestChecksumCalculation:'WHEN_REQUIRED',responseChecksumValidation:'WHEN_REQUIRED',requestHandler:{connectionTimeout:5000,requestTimeout:15000}});
const alice=createS3MediaStore(config,{kind:'user',userId:'alice'}),bob=createS3MediaStore(config,{kind:'user',userId:'bob'});
const keys=new Set();let created=false;
const bytes=text=>new TextEncoder().encode(text);
async function put(path,text){keys.add(path);const result=await alice.put(path,bytes(text),{contentType:'image/jpeg',upsert:false});assert.equal(result.error,null);}
before(async()=>{await admin.send(new CreateBucketCommand({Bucket:bucket}),{abortSignal:AbortSignal.timeout(15000)});created=true;});
after(async()=>{
  try{
    if(created){
      if(keys.size){const result=await admin.send(new DeleteObjectsCommand({Bucket:bucket,Delete:{Objects:[...keys].map(Key=>({Key}))}}),{abortSignal:AbortSignal.timeout(15000)});assert.ok(!result.Errors?.length);}
      await admin.send(new DeleteBucketCommand({Bucket:bucket}),{abortSignal:AbortSignal.timeout(15000)});
    }
  }finally{alice.close();bob.close();admin.destroy();}
});

test('local store retains exact bytes, ETag and size through GET and HEAD; missing is explicit',async()=>{
  const path='alice/read/a.jpg';await put(path,'exact-photo');
  const get=await alice.get(path,{maxBytes:11,signal:AbortSignal.timeout(15000)});assert.equal(get.error,null);assert.equal(await get.data.text(),'exact-photo');
  const head=await admin.send(new HeadObjectCommand({Bucket:bucket,Key:path}),{abortSignal:AbortSignal.timeout(15000)});
  assert.equal(head.ContentLength,11);assert.ok(head.ETag);assert.equal(get.data.headers.get('etag'),head.ETag);
  assert.equal((await alice.download('alice/read/missing.jpg')).error.kind,'missing');
  assert.equal((await alice.get(path,{maxBytes:2,signal:AbortSignal.timeout(15000)})).error.kind,'failed');
});
test('two user scopes cannot obtain URLs, read, write or copy another owner’s key',async()=>{
  const path='alice/privacy/a.jpg';await put(path,'private');
  for(const call of [()=>bob.signGet(path,3600),()=>bob.download(path),()=>bob.put(path,bytes('overwrite'),{contentType:'image/jpeg',upsert:true}),()=>bob.copy(path,'bob/privacy/a.jpg'),()=>bob.remove([path])])assert.equal((await call()).error.kind,'denied');
  assert.equal(await (await alice.download(path)).data.text(),'private');
});
test('conditional PUT is atomic: one concurrent creator wins and the loser never overwrites it',async()=>{
  const path='alice/race/a.jpg';keys.add(path);
  const results=await Promise.all(['first','second'].map(text=>alice.put(path,bytes(text),{contentType:'image/jpeg',upsert:false})));
  assert.equal(results.filter(r=>r.error===null).length,1);assert.equal(results.filter(r=>r.error?.kind==='exists').length,1);
  const winner=results[0].error===null?'first':'second';assert.equal(await (await alice.download(path)).data.text(),winner);
});
test('local copy preserves bytes and an existing destination survives a conflicting copy',async()=>{
  const from='alice/copy/source.jpg',to='alice/copy/destination.jpg';await put(from,'source');keys.add(to);
  assert.equal((await alice.copy(from,to)).error,null);assert.equal(await (await alice.download(to)).data.text(),'source');
  assert.equal((await alice.put(from,bytes('changed'),{contentType:'image/jpeg',upsert:true})).error,null);
  assert.equal((await alice.copy(from,to)).error.kind,'exists');assert.equal(await (await alice.download(to)).data.text(),'source');
});
test('presigned PUT requires signed headers; GET is private without its query and has a bounded expiry',async()=>{
  const path='alice/signed/a.jpg';keys.add(path);
  const upload=await alice.signPut(path,{upsert:false,contentType:'image/jpeg',expiresIn:300});assert.equal(upload.error,null);
  const sent=await fetch(upload.data.signedUrl,{method:'PUT',headers:upload.data.headers,body:bytes('signed'),redirect:'error',signal:AbortSignal.timeout(15000)});await sent.arrayBuffer();assert.equal(sent.status,200);
  const repeated=await fetch(upload.data.signedUrl,{method:'PUT',headers:upload.data.headers,body:bytes('changed'),redirect:'error',signal:AbortSignal.timeout(15000)});await repeated.arrayBuffer();assert.equal(repeated.status,412);
  const signed=await alice.signGet(path,300);assert.equal(signed.error,null);assert.equal(new URL(signed.data.signedUrl).searchParams.get('X-Amz-Expires'),'300');
  const get=await fetch(signed.data.signedUrl,{redirect:'error',signal:AbortSignal.timeout(15000)});assert.equal(get.status,200);assert.equal(await get.text(),'signed');
  const expiredUrl=await getSignedUrl(admin,new GetObjectCommand({Bucket:bucket,Key:path}),{expiresIn:30,signingDate:new Date(Date.now()-120000)});
  const expired=await fetch(expiredUrl,{redirect:'error',signal:AbortSignal.timeout(15000)});const expiredBody=await expired.text();assert.equal(expired.status,403);assert.match(expiredBody,/expired/i);
  const anonymous=new URL(signed.data.signedUrl);anonymous.search='';const denied=await fetch(anonymous,{redirect:'error',signal:AbortSignal.timeout(15000)});await denied.arrayBuffer();assert.equal(denied.status,403);
  const wrong=await alice.signPut('alice/signed/wrong.jpg',{upsert:false,contentType:'image/jpeg'});keys.add('alice/signed/wrong.jpg');
  const badHeaders=await fetch(wrong.data.signedUrl,{method:'PUT',headers:{...wrong.data.headers,'Content-Type':'image/png'},body:bytes('bad'),redirect:'error',signal:AbortSignal.timeout(15000)});await badHeaders.arrayBuffer();assert.equal(badHeaders.status,403);
});
test('cursor listing is complete across pages and represents nested objects as folders',async()=>{
  for(const name of ['a.jpg','b.jpg','c.jpg','d.jpg','nested/a.jpg'])await put('alice/list/'+name,name);
  const entries=[];let cursor;
  for(let n=0;n<10;n++){
    const result=await alice.list('alice/list',{limit:2,cursor});assert.equal(result.error,null);assert.ok(result.data.entries.length<=2);entries.push(...result.data.entries);cursor=result.data.nextCursor;
    if(!cursor)break;
  }
  assert.equal(cursor,null);assert.deepEqual(entries.map(e=>e.name).sort(),['a.jpg','b.jpg','c.jpg','d.jpg','nested']);assert.equal(entries.find(e=>e.name==='nested').directory,true);
});
test('removal is idempotent and deleted keys are no longer readable',async()=>{
  const path='alice/delete/a.jpg';await put(path,'delete');assert.equal((await alice.remove([path])).error,null);assert.equal((await alice.remove([path])).error,null);assert.equal((await alice.download(path)).error.kind,'missing');
});
