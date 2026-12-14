import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {executeR2CopyBatch,r2CopyCatalog} from '../scripts/lib/r2-backfill-executor.ts';
import {planR2CopyBatch} from '../scripts/lib/r2-backfill-batch.mjs';
import {MediaFailure} from '../src/lib/media/store/types.ts';
const body=new TextEncoder().encode('original bytes');
const entry=n=>({path:'owner/meal/'+n+'.jpg',bytes:body.length,sha256:createHash('sha256').update(body).digest('hex'),generation:'generation-1',contentType:'image/jpeg',cacheControl:'3600'});
function setup(entries=[entry(0)]){
 const events=[],journal=[],objects=new Map(),certificates=new Map();let sourceBody=body;
 const source={principal:{kind:'service'},async get(path,{signal,maxBytes}){signal.throwIfAborted();events.push('source:'+path);assert.ok(maxBytes<=20*1024*1024);return{data:new Response(sourceBody,{headers:{'content-type':'image/jpeg','cache-control':'private, max-age=898, must-revalidate'}}),error:null};}};
 const destination={principal:{kind:'service'},async put(path,bytes,options){events.push('put:'+path);assert.equal(options.upsert,false);assert.deepEqual(bytes,body);assert.equal(options.contentType,'image/jpeg');assert.equal(options.cacheControl,'3600');if(objects.has(path))return{data:null,error:new MediaFailure('exists','exists')};objects.set(path,new Uint8Array(bytes));return{data:{path},error:null};},async get(path){events.push('verify:'+path);return objects.has(path)?{data:new Response(objects.get(path),{headers:{'content-type':'image/jpeg','cache-control':'max-age=3600'}}),error:null}:{data:null,error:new MediaFailure('missing','missing')};},async remove(){throw Error('Deletion forbidden');}};
 const catalog={async read(path){events.push('catalog:'+path);return certificates.get(path)??null;},async insert(row){events.push('certify:'+row.path);certificates.set(row.path,{...row});}};
 const options={source,destination,catalog,async fence(row){events.push('fence:'+row.path);},async record(row){journal.push(row);},signal:new AbortController().signal};
 return{entries,options,events,journal,objects,certificates,set sourceBody(v){sourceBody=v;}};
}
test('copies exact bytes create-only, verifies and fences again before certification',async()=>{
 const f=setup(),r=await executeR2CopyBatch(f.entries,f.options);assert.deepEqual(r,{complete:true,certified:1,remaining:[]});assert.deepEqual(f.events,['fence:'+entry(0).path,'catalog:'+entry(0).path,'source:'+entry(0).path,'verify:'+entry(0).path,'put:'+entry(0).path,'verify:'+entry(0).path,'verify:'+entry(0).path,'fence:'+entry(0).path,'certify:'+entry(0).path,'catalog:'+entry(0).path]);assert.deepEqual(f.journal.map(x=>x.state),['started','certified']);
});
test('same bytes already in R2 reconcile; changed immutable destination stops before certification',async()=>{
 for(const equal of [true,false]){const f=setup();f.objects.set(entry(0).path,equal?body:new TextEncoder().encode('different'));const r=await executeR2CopyBatch(f.entries,f.options);assert.equal(r.complete,equal);assert.equal(f.certificates.size,equal?1:0);if(!equal)assert.equal(r.failure,'destination-conflict');assert.deepEqual(f.objects.get(entry(0).path),equal?body:new TextEncoder().encode('different'));}
});
test('retry after certification reconciles current source and destination without replacing certificate',async()=>{
 const f=setup();await executeR2CopyBatch(f.entries,f.options);const cert=f.certificates.get(entry(0).path);f.events.length=0;assert.equal((await executeR2CopyBatch(f.entries,f.options)).complete,true);assert.equal(f.certificates.get(entry(0).path),cert);assert.equal(f.events.filter(x=>x.startsWith('certify:')).length,0);assert.ok(f.events.some(x=>x.startsWith('verify:')));
});
test('lost destination acknowledgement is read back before certificate publication',async()=>{
 const f=setup(),put=f.options.destination.put;f.options.destination.put=async(...args)=>{await put(...args);throw Error('ack lost');};assert.equal((await executeR2CopyBatch(f.entries,f.options)).complete,true);assert.equal(f.certificates.size,1);
});
test('catalog outage or existing certificate mismatch stops before any object write',async()=>{
 for(const conflict of [true,false]){const f=setup();if(conflict)f.certificates.set(entry(0).path,{...entry(0),sha256:'a'.repeat(64)});else f.options.catalog.read=async()=>{throw Error('offline');};const r=await executeR2CopyBatch(f.entries,f.options);assert.equal(r.complete,false);assert.equal(f.objects.size,0);assert.equal(f.events.filter(x=>x.startsWith('put:')).length,0);}
});
test('source bytes or metadata changes never write or certify',async()=>{
 for(const kind of ['bytes','metadata']){const f=setup();if(kind==='bytes')f.sourceBody=new TextEncoder().encode('wrong');else f.options.source.get=async()=>({data:new Response(body,{headers:{'content-type':'image/png'}}),error:null});assert.equal((await executeR2CopyBatch(f.entries,f.options)).complete,false);assert.equal(f.objects.size,0);assert.equal(f.certificates.size,0);}
});
test('refused immutability fence prevents reads; second fence conflict prevents certificates',async()=>{
 for(const failAt of [1,2]){const f=setup();let calls=0;f.options.fence=async()=>{if(++calls===failAt)throw Error('generation changed or policy remains');};assert.equal((await executeR2CopyBatch(f.entries,f.options)).complete,false);assert.equal(f.certificates.size,0);if(failAt===1)assert.equal(f.objects.size,0);}
});
test('stop on first failed object preserves completed prefix and remaining paths',async()=>{
 const f=setup([entry(0),entry(1),entry(2)]);f.options.fence=async e=>{if(e.path===entry(1).path)throw Error('conflict');};const r=await executeR2CopyBatch(f.entries,f.options);assert.equal(r.complete,false);assert.equal(r.certified,1);assert.deepEqual(r.remaining,[entry(1).path,entry(2).path]);assert.equal(f.journal.some(x=>x.path===entry(2).path),false);
});
test('whole chunk size/path/byte guards run before any I/O',async()=>{
 for(const rows of [Array.from({length:26},(_,i)=>entry(i)),[{...entry(0),bytes:0}],[{...entry(0),bytes:21*1024*1024}],[entry(0),entry(0)],[{...entry(0),path:'owner/../x'}],Array.from({length:4},(_,i)=>({...entry(i),bytes:20*1024*1024}))]){const f=setup(rows);await assert.rejects(executeR2CopyBatch(rows,f.options));assert.deepEqual(f.events,[]);}
});
test('abort after destination write cannot publish certificate or move to next object',async()=>{
 const f=setup([entry(0),entry(1)]),controller=new AbortController(),put=f.options.destination.put;f.options.signal=controller.signal;f.options.destination.put=async(...args)=>{const r=await put(...args);controller.abort();return r;};const r=await executeR2CopyBatch(f.entries,f.options);assert.equal(r.failure,'aborted');assert.equal(f.certificates.size,0);assert.equal(f.objects.has(entry(1).path),false);
});
test('journal failure never produces a completed batch',async()=>{
 const f=setup();f.options.record=async()=>{throw Error('disk unavailable');};await assert.rejects(executeR2CopyBatch(f.entries,f.options),/disk unavailable/);assert.equal(f.objects.size,0);
});
function dbCatalog(existing,{loseAck=false,failRead=false}={}){
 let row=existing,inserts=0;
 const db={from(table){
  assert.equal(table,'media_r2_copy');
  return{
   select(columns){
    assert.equal(columns,'path,bytes,sha256');
    return{eq(key,path){
     assert.equal(key,'path');assert.equal(path,entry(0).path);
     return{abortSignal(){return{async maybeSingle(){return{data:row,error:failRead?Error('offline'):null};}};}};
    }};
   },
   insert(copy){
    inserts++;return{async abortSignal(){if(!row)row=copy;return{error:loseAck||existing?Error('unknown or conflict'):null};}};
   }
  };
 }};
 return{catalog:r2CopyCatalog(db),get inserts(){return inserts;},get row(){return row;}};
}
test('real catalog adapter reconciles lost insert acknowledgement but refuses different certificate',async()=>{
 const {path,bytes,sha256}=entry(0),copy={path,bytes,sha256};
 for(const loseAck of [false,true]){const f=dbCatalog(null,{loseAck});await f.catalog.insert(copy,new AbortController().signal);assert.deepEqual(f.row,copy);assert.equal(f.inserts,1);}
 const f=dbCatalog({...copy,sha256:'b'.repeat(64)});await assert.rejects(f.catalog.insert(copy,new AbortController().signal),/catalog-insert-unresolved/);assert.equal(f.row.sha256,'b'.repeat(64));
});
test('real catalog read failure never becomes a certificate absence',async()=>{const f=dbCatalog(null,{failRead:true});await assert.rejects(f.catalog.read(entry(0).path,new AbortController().signal),/catalog-read-failed/);});

test('matching destination bytes with different content metadata cannot certify',async()=>{const f=setup(),get=f.options.destination.get;let reads=0;f.options.destination.get=async(...args)=>{const r=await get(...args);if(++reads===3)r.data.headers.set('content-type','image/png');return r;};const r=await executeR2CopyBatch(f.entries,f.options);assert.equal(r.failure,'destination-metadata-conflict');assert.equal(f.certificates.size,0);});

test('matching prior certificate revoked, changed or unreadable during final fence never reports certified',async()=>{
 for(const fault of ['revoked','changed','unavailable']){
  const f=setup(),e=entry(0);f.certificates.set(e.path,{path:e.path,bytes:e.bytes,sha256:e.sha256});f.objects.set(e.path,body);let fences=0;
  f.options.fence=async()=>{if(++fences===2){if(fault==='revoked')f.certificates.delete(e.path);if(fault==='changed')f.certificates.set(e.path,{...e,sha256:'f'.repeat(64)});if(fault==='unavailable')f.options.catalog.read=async()=>{throw Error('catalog unavailable');};}};
  const r=await executeR2CopyBatch(f.entries,f.options);assert.equal(r.complete,false);assert.equal(r.certified,0);assert.equal(f.events.some(x=>x.startsWith('certify:')),false);assert.equal(f.journal.some(x=>x.state==='certified'),false);if(fault==='revoked')assert.equal(f.certificates.has(e.path),false);
 }
});

test('the actual executor accepts the planner-produced chunk and preserves its source descriptor',async()=>{
 const f=setup(),now=Date.parse('2026-12-09T12:00Z');const plan=planR2CopyBatch(f.entries.map(e=>({...e,referenced:true,modifiedAt:'2026-12-08T00:00Z'})),{now,createOnlyDeployment:{revision:'a'.repeat(40),liveRevision:'a'.repeat(40),readyAt:'2026-12-08T00:00Z'}});
 assert.equal((await executeR2CopyBatch(plan.copy,f.options)).complete,true);assert.equal(f.certificates.size,1);
});

test('empty planner output is a clean no-op with no I/O or journal writes',async()=>{const f=setup([]);assert.deepEqual(await executeR2CopyBatch([],f.options),{complete:true,certified:0,remaining:[]});assert.deepEqual(f.events,[]);assert.deepEqual(f.journal,[]);});
test('certificate committed before a journal failure remains reconcilable without false completion',async()=>{const f=setup();f.options.record=async row=>{if(row.state==='certified')throw Error('disk full');f.journal.push(row);};const r=await executeR2CopyBatch(f.entries,f.options);assert.equal(r.complete,false);assert.equal(r.certified,0);assert.equal(f.certificates.size,1);assert.equal(f.journal.at(-1).state,'failed');});

test('Supabase\'s own authenticated-read cache header is not object metadata: an uncached original copies with none',async()=>{
 const plain={...entry(0)};delete plain.cacheControl;const f=setup([plain]);
 f.options.source.get=async(path,{signal})=>{signal.throwIfAborted();return{data:new Response(body,{headers:{'content-type':'image/jpeg','cache-control':'private, no-cache'}}),error:null};};
 let put;const original=f.options.destination.put;f.options.destination.put=async(path,bytes,options)=>{put=options;return original(path,bytes,{...options,cacheControl:'3600'});};
 const verify=f.options.destination.get;f.options.destination.get=async(...args)=>{const r=await verify(...args);if(r.data){const h=new Headers(r.data.headers);h.delete('cache-control');return{...r,data:new Response(r.data.body,{headers:h})};}return r;};
 const r=await executeR2CopyBatch(f.entries,f.options);
 assert.deepEqual(r,{complete:true,certified:1,remaining:[]});assert.equal(put.cacheControl,undefined);
});

test('a missing certified R2 object is restored create-only from matching primary bytes without replacing its certificate',async()=>{
 const f=setup();await executeR2CopyBatch(f.entries,f.options);const certificate=f.certificates.get(entry(0).path);f.objects.clear();f.events.length=0;
 assert.equal((await executeR2CopyBatch(f.entries,f.options)).complete,true);
 assert.deepEqual(f.objects.get(entry(0).path),body);assert.equal(f.certificates.get(entry(0).path),certificate);
 assert.equal(f.events.filter(e=>e.startsWith('put:')).length,1);assert.equal(f.events.filter(e=>e.startsWith('certify:')).length,0);
});
test('a missing certified R2 object cannot be reconstructed after the primary bytes are gone',async()=>{
 const f=setup();await executeR2CopyBatch(f.entries,f.options);f.objects.clear();f.events.length=0;
 f.options.source.get=async()=>({data:null,error:new MediaFailure('missing','gone')});
 const result=await executeR2CopyBatch(f.entries,f.options);assert.equal(result.complete,false);assert.equal(result.failure,'source-read-failed');assert.equal(f.events.filter(e=>e.startsWith('put:')).length,0);
});

test('equal existing bytes with only cache metadata different certify without rewriting and report the difference',async()=>{
 const f=setup();f.objects.set(entry(0).path,body);const get=f.options.destination.get;
 f.options.destination.get=async(...args)=>{const r=await get(...args);r.data.headers.delete('cache-control');return r;};
 const r=await executeR2CopyBatch(f.entries,f.options);assert.equal(r.complete,true);assert.equal(r.certified,1);assert.equal(r.cacheControlDiffered,1);assert.equal(f.journal.at(-1).code,'cache-control-differs');assert.equal(f.certificates.size,1);assert.deepEqual(f.objects.get(entry(0).path),body);
});
test('equal existing bytes with a content encoding mismatch never certify',async()=>{
 const f=setup();f.objects.set(entry(0).path,body);const get=f.options.destination.get;f.options.destination.get=async(...args)=>{const r=await get(...args);r.data.headers.set('content-encoding','gzip');return r;};const r=await executeR2CopyBatch(f.entries,f.options);assert.equal(r.complete,false);assert.equal(r.failure,'destination-metadata-conflict');assert.equal(f.certificates.size,0);
});

test('fresh R2 writes losing cache metadata and pre-existing unexpected cache values both fail',async()=>{for(const fresh of [true,false]){const f=setup();if(!fresh)f.objects.set(entry(0).path,body);const get=f.options.destination.get;f.options.destination.get=async(...args)=>{const r=await get(...args);if(r.data){if(fresh)r.data.headers.delete('cache-control');else r.data.headers.set('cache-control','public, max-age=31536000');}return r;};const r=await executeR2CopyBatch(f.entries,f.options);assert.equal(r.complete,false);assert.equal(r.failure,'destination-metadata-conflict');assert.equal(f.certificates.size,0);}});
