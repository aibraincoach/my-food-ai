import test from 'node:test';
import assert from 'node:assert/strict';
import {Readable} from 'node:stream';
import {abortSignals} from '../src/lib/cancellation.ts';
import {readFileSync} from 'node:fs';
import {createS3MediaStore,s3MediaFailure,mediaTransferDeadlineMs} from '../src/lib/media/store/s3-server.ts';
import {encodeMediaCursor,decodeMediaCursor} from '../src/lib/media/store/cursor.ts';

const config={mode:'r2',endpoint:'https://'+'a'.repeat(32)+'.r2.cloudflarestorage.com',bucket:'private-media',credentials:{accessKeyId:'LOCAL_SYNTHETIC_ACCESS',secretAccessKey:'local-synthetic-secret-used-only-in-offline-tests'}};
const user={kind:'user',userId:'alice'};
const signal=()=>new AbortController().signal;
const response=(body='',statusCode=200,headers={})=>({response:{statusCode,headers,body:Readable.from(body?[Buffer.from(body)]:[])}});
const xmlError=(code,status)=>response(`<Error><Code>${code}</Code><Message>synthetic</Message></Error>`,status,{'content-type':'application/xml'});

test('S3 factory is server-only and rejects public/non-loopback endpoints or missing explicit credentials',()=>{
  assert.match(readFileSync(new URL('../src/lib/media/store/s3-server.ts',import.meta.url),'utf8'),/^import 'server-only';/);
  for(const change of [{endpoint:'https://public.r2.dev'},{endpoint:'http://'+'a'.repeat(32)+'.r2.cloudflarestorage.com'},{endpoint:'https://user:pass@'+ 'a'.repeat(32)+'.r2.cloudflarestorage.com'},{credentials:{accessKeyId:'',secretAccessKey:''}}])assert.throws(()=>createS3MediaStore({...config,...change},user));
  assert.throws(()=>createS3MediaStore({...config,mode:'local',endpoint:'http://remote.invalid'},user));
});
test('S3 user scope refuses cross-owner operations before transport and preserves valid bulk entries',async()=>{
  let calls=0;const store=createS3MediaStore(config,user,{handle(){calls++;assert.fail('unexpected transport');}});
  try{
    for(const call of [()=>store.get('bob/p/a',{maxBytes:10,signal:signal()}),()=>store.download('bob/p/a'),()=>store.put('bob/p/a',new Uint8Array([1]),{contentType:'image/jpeg',upsert:false}),()=>store.copy('alice/p/a','bob/p/a'),()=>store.copy('bob/p/a','alice/p/a'),()=>store.remove(['bob/p/a']),()=>store.signGet('bob/p/a',3600),()=>store.signPut('bob/p/a',{upsert:false}),()=>store.list('bob/p',{limit:100})])assert.equal((await call()).error.kind,'denied');
    const bulk=await store.signGetMany(['alice/p/a','bob/p/b'],3600);
    assert.ok(bulk.data[0].signedUrl);assert.equal(bulk.data[1].failureKind,'denied');assert.equal(calls,0);
  }finally{store.close();}
});
test('presigning is local, keeps bucket private and requires content type plus create-only header',async()=>{
  let calls=0;const store=createS3MediaStore(config,user,{handle(){calls++;assert.fail('presigning must not perform a request');}});
  try{
    const signed=await store.signPut('alice/p/0.jpg',{upsert:false,contentType:'image/jpeg'});
    assert.equal(signed.error,null);const url=new URL(signed.data.signedUrl);
    assert.equal(url.hostname,new URL(config.endpoint).hostname);assert.equal(url.pathname,'/private-media/alice/p/0.jpg');
    assert.equal(url.searchParams.get('X-Amz-Expires'),'7200');assert.match(url.searchParams.get('X-Amz-SignedHeaders'),/content-type/);assert.match(url.searchParams.get('X-Amz-SignedHeaders'),/if-none-match/);
    assert.deepEqual(signed.data.headers,{'Content-Type':'image/jpeg','If-None-Match':'*'});
    const overwrite=await store.signPut('alice/p/0.jpg',{upsert:true});assert.equal(overwrite.data.headers['If-None-Match'],undefined);
    assert.equal((await store.signGet('alice/p/0.jpg',7201)).error.kind,'failed');assert.equal(calls,0);
  }finally{store.close();}
});
test('R2 PUT and COPY send signed create-only conditions and map synthetic412 conflicts',async()=>{
  const requests=[];let conflict=false;
  const store=createS3MediaStore(config,user,{async handle(request){
    requests.push(request);
    if(request.headers['x-amz-copy-source'])assert.equal(request.headers['if-none-match'],undefined,'copy sends only the documented destination condition');
    else assert.equal(request.headers['if-none-match'],'*');
    if(conflict)return xmlError('PreconditionFailed',412);
    if(request.headers['x-amz-copy-source']){
      assert.equal(request.headers['cf-copy-destination-if-none-match'],'*');
      assert.match(request.headers.authorization,/cf-copy-destination-if-none-match/);
      return response('<CopyObjectResult><ETag>"copy"</ETag><LastModified>2026-12-05T00:00:00Z</LastModified></CopyObjectResult>');
    }
    return response('',200,{etag:'"put"'});
  }});
  try{
    assert.equal((await store.put('alice/p/a',new Uint8Array([1,2]),{contentType:'image/jpeg',upsert:false})).error,null);
    assert.equal((await store.copy('alice/p/a','alice/p/b')).error,null);
    conflict=true;assert.equal((await store.copy('alice/p/a','alice/p/b')).error.kind,'exists');
    assert.equal(requests.length,3,'one request per operation, no HEAD or retry');assert.ok(requests.every(r=>r.method==='PUT'));
  }finally{store.close();}
});
test('409 conflicts are exists only for a conditional creation; remove/list409 remain failures',async()=>{
  const cause={$metadata:{httpStatusCode:409},name:'ConditionalRequestConflict'};
  assert.equal(s3MediaFailure(cause,'put-create').kind,'exists');
  assert.equal(s3MediaFailure(cause,'put-overwrite').kind,'failed');
  assert.equal(s3MediaFailure({...cause,name:'OperationAborted'},'copy-create').kind,'failed');
  const store=createS3MediaStore(config,user,{async handle(){return xmlError('ConditionalRequestConflict',409);}});
  try{assert.equal((await store.remove(['alice/p/a'])).error.kind,'failed');assert.equal((await store.list('alice/p',{limit:2})).error.kind,'failed');}finally{store.close();}
});
test('upload deadline grows for a20MiB original and stays within the existing120s cap',()=>{
  assert.equal(mediaTransferDeadlineMs(20*1024*1024),80000);assert.equal(mediaTransferDeadlineMs(200*1024*1024),120000);assert.equal(mediaTransferDeadlineMs(1024),15000);
});
test('zero-byte folder markers are a visible inventory issue rather than an empty listing',async()=>{
  const store=createS3MediaStore(config,user,{async handle(){return response('<ListBucketResult><IsTruncated>false</IsTruncated><Contents><Key>alice/p/</Key><Size>0</Size></Contents></ListBucketResult>');}});
  try{assert.equal((await store.list('alice/p',{limit:2})).error.kind,'failed');}finally{store.close();}
});
test('S3 GET preserves bytes and metadata, reports missing/denied, and enforces the byte bound',async()=>{
  let mode='ok';const store=createS3MediaStore(config,user,{async handle(){
    if(mode==='missing')return xmlError('NoSuchKey',404);if(mode==='denied')return xmlError('AccessDenied',403);
    return response('photo-bytes',200,{'content-type':'image/jpeg','content-length':'11',etag:'"exact"'});
  }});
  try{
    const read=await store.get('alice/p/a',{maxBytes:11,signal:signal()});assert.equal(read.error,null);assert.equal(await read.data.text(),'photo-bytes');assert.equal(read.data.headers.get('etag'),'"exact"');
    assert.equal((await store.get('alice/p/a',{maxBytes:3,signal:signal()})).error.kind,'failed');
    mode='missing';assert.equal((await store.download('alice/p/a')).error.kind,'missing');mode='denied';assert.equal((await store.download('alice/p/a')).error.kind,'failed');
  }finally{store.close();}
});
test('S3 failures retain Error stacks/causes and an outage makes only one request',async()=>{
  const cause={$metadata:{httpStatusCode:404},name:'NoSuchBucket'};const error=s3MediaFailure(cause);assert.ok(error instanceof Error);assert.equal(error.kind,'failed');assert.equal(error.cause,cause);
  let calls=0;const store=createS3MediaStore(config,user,{async handle(){calls++;return xmlError('InternalError',500);}});
  try{assert.equal((await store.get('alice/p/a',{maxBytes:10,signal:signal()})).error.kind,'failed');assert.equal(calls,1);}finally{store.close();}
});
test('S3 listing preserves folders, UTF8 cursor continuation and rejects tampering',async()=>{
  let calls=0;const directory='alice/食事';
  const store=createS3MediaStore(config,user,{async handle(request){
    calls++;const next=request.query['continuation-token'];
    if(next){assert.equal(next,'opaque-続き');return response(`<ListBucketResult><IsTruncated>false</IsTruncated><Contents><Key>${directory}/z.jpg</Key></Contents></ListBucketResult>`);}
    return response(`<ListBucketResult><IsTruncated>true</IsTruncated><NextContinuationToken>opaque-続き</NextContinuationToken><Contents><Key>${directory}/a.jpg</Key></Contents><CommonPrefixes><Prefix>${directory}/folder/</Prefix></CommonPrefixes></ListBucketResult>`);
  }});
  try{
    const first=await store.list(directory,{limit:2});assert.equal(first.error,null);assert.deepEqual(first.data.entries,[{name:'a.jpg',directory:false},{name:'folder',directory:true}]);
    const decoded=decodeMediaCursor(first.data.nextCursor);assert.equal(decoded.token,'opaque-続き');
    const bad=encodeMediaCursor({...decoded,directory:'bob/p'});assert.equal((await store.list(directory,{limit:2,cursor:bad})).error.kind,'failed');
    const last=await store.list(directory,{limit:2,cursor:first.data.nextCursor});assert.equal(last.data.entries[0].name,'z.jpg');assert.equal(last.data.nextCursor,null);assert.equal(calls,2);
    const capped=encodeMediaCursor({...decoded,page:100});assert.equal((await store.list(directory,{limit:2,cursor:capped})).error.kind,'failed');assert.equal(calls,2);
  }finally{store.close();}
});
test('local S3 copy uses atomic create-only PUT rather than relying on R2-specific copy headers',async()=>{
  const methods=[];const store=createS3MediaStore({...config,mode:'local',endpoint:'http://127.0.0.1:1'},user,{async handle(request){
    methods.push(request.method);
    if(request.method==='GET')return response('original',200,{'content-type':'image/jpeg','content-length':'8'});
    assert.equal(request.headers['if-none-match'],'*');assert.deepEqual(Buffer.from(request.body),Buffer.from('original'));return response();
  }});
  try{assert.equal((await store.copy('alice/p/a','alice/p/b')).error,null);assert.deepEqual(methods,['GET','PUT']);}finally{store.close();}
});


test('GET and download derive an80s bound for20MiB while caller abort remains effective', async t => {
  const deadlines=[];
  t.mock.method(abortSignals, 'timeout', ms => {deadlines.push(ms); return new AbortController().signal;});
  const store=createS3MediaStore(config,user,{async handle(){return response('bytes',200,{'content-length':'5'});}});
  try {
    const read=await store.get('alice/p/a',{maxBytes:20*1024*1024,signal:signal()});assert.equal(await read.data.text(),'bytes');
    assert.equal(await (await store.download('alice/p/a')).data.text(),'bytes');
    assert.ok(deadlines.length>=3);assert.ok(deadlines.every(ms=>ms===80000));
    const controller=new AbortController();controller.abort(Error('caller stop'));
    const cancelled=await store.get('alice/p/a',{maxBytes:20*1024*1024,signal:controller.signal});
    if(cancelled.error)assert.equal(cancelled.error.kind,'failed');else await assert.rejects(cancelled.data.text(),/caller stop/);
  }finally{store.close();}
});
test('S3 refuses header-shaped or invalid cacheControl before transport', async()=>{
  let calls=0;const store=createS3MediaStore(config,user,{async handle(){calls++;return response();}});
  try{for(const cacheControl of ['max-age=10','-1','1.5','Infinity','9007199254740992'])assert.equal((await store.put('alice/p/a',new Uint8Array([1]),{contentType:'image/jpeg',upsert:false,cacheControl})).error.kind,'failed');assert.equal(calls,0);}finally{store.close();}
});

test('object existence and bucket health use HEAD without downloading image bytes',async()=>{
 const requests=[],store=createS3MediaStore(config,{kind:'service'},{async handle(request){requests.push(request);return response('',200,{'content-length':'3'});}});
 try{
  assert.equal((await store.head('alice/p/0.jpg')).data.bytes,3);
  assert.equal((await store.probe()).error,null);
  assert.deepEqual(requests.map(r=>r.method),['HEAD','HEAD']);
 }finally{store.close();}
});
test('HEAD keeps a missing object distinct from rejected bucket credentials',async()=>{
 const store=createS3MediaStore(config,{kind:'service'},{async handle(request){return xmlError(request.path.endsWith('.jpg')?'NoSuchKey':'AccessDenied',request.path.endsWith('.jpg')?404:403);}});
 try{assert.equal((await store.head('alice/p/0.jpg')).error.kind,'missing');assert.equal((await store.probe()).error.kind,'failed');}finally{store.close();}
});

test('an authenticated R2 AccessDenied is HTTP503 while an out-of-scope principal stays HTTP404',async()=>{
 const {mediaReadFailureStatus}=await import('../src/lib/media/store/types.ts');
 const store=createS3MediaStore(config,user,{async handle(){return xmlError('AccessDenied',403);}});
 try{
  const backend=await store.get('alice/p/0.jpg',{maxBytes:10,signal:signal()});assert.equal(backend.error.kind,'failed');assert.equal(mediaReadFailureStatus(backend.error),503);
  const outside=await store.get('bob/p/0.jpg',{maxBytes:10,signal:signal()});assert.equal(outside.error.kind,'denied');assert.equal(mediaReadFailureStatus(outside.error),404);
 }finally{store.close();}
});

test('scoped user views share the service transport and cannot escalate or close it',async()=>{
 let destroyed=0,calls=0;const store=createS3MediaStore(config,{kind:'service'},{async handle(){calls++;return response('',200,{'content-length':'3'});},destroy(){destroyed++;}});
 const alice=store.scoped(user),bob=store.scoped({kind:'user',userId:'bob'});
 assert.throws(()=>alice.scoped({kind:'service'}),/Only a service/);
 alice.close();assert.equal(destroyed,0);
 assert.equal((await bob.head('alice/p/0.jpg')).error.kind,'denied');assert.equal(calls,0);
 assert.equal((await alice.head('alice/p/0.jpg')).data.bytes,3);assert.equal(calls,1);
 store.close();assert.equal(destroyed,1);
});
