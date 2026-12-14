import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtempSync, readFileSync, statSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {MediaFailure} from '../src/lib/media/store/types.ts';
import {sourceMetadata, copyCacheControl, fsyncJournal, runBackfill} from '../scripts/lib/r2-backfill-operator.ts';

const owner='00000000-0000-4000-8000-000000000001';
const path=n=>`${owner}/00000000-0000-4000-8000-00000000000${n}/0.jpg`;
const body=new TextEncoder().encode('jpeg-bytes');
function world(paths,{cacheControl='no-cache'}={}){
 const rows=new Map(paths.map(p=>[p,{path:p,version:'v1',size:String(body.length),mimetype:'image/jpeg',cacheControl}]));
 const objects=new Map(),certificates=new Map(),journal=[],events=[];
 const source={principal:{kind:'service'},
  async download(p,{maxBytes}){events.push('download:'+p);if(rows.has(p))assert.equal(maxBytes,body.length);return rows.has(p)?{data:new Blob([body]),error:null}:{data:null,error:new MediaFailure('missing','missing')};},
  async get(p,{signal}){signal.throwIfAborted();events.push('get:'+p);return{data:new Response(body,{headers:{'content-type':'image/jpeg','cache-control':'private, no-cache'}}),error:null};}};
 const destination={principal:{kind:'service'},
  async put(p,bytes,options){events.push('put:'+p);assert.equal(options.upsert,false);if(objects.has(p))return{data:null,error:new MediaFailure('exists','exists')};objects.set(p,{bytes:new Uint8Array(bytes),cacheControl:options.cacheControl});return{data:{path:p},error:null};},
  async get(p){const o=objects.get(p);if(!o)return{data:null,error:new MediaFailure('missing','missing')};const h={'content-type':'image/jpeg'};if(o.cacheControl)h['cache-control']='max-age='+o.cacheControl;return{data:new Response(o.bytes,{headers:h}),error:null};},
  async download(p){const o=objects.get(p);return o?{data:new Blob([o.bytes]),error:null}:{data:null,error:new MediaFailure('missing','missing')};}};
 const catalog={async read(p){return certificates.get(p)??null;},async insert(row){certificates.set(row.path,{...row});}};
 const deps={referenced:async()=>[],read:async ps=>ps.flatMap(p=>rows.has(p)?[{...rows.get(p)}]:[]),source,destination,catalog,record:async o=>{journal.push(o);},signal:new AbortController().signal};
 return{rows,objects,certificates,journal,events,deps};
}

test('cache metadata: max-age keeps its seconds, no-cache and none carry nothing, anything else is refused',()=>{
 assert.equal(copyCacheControl('max-age=3600'),'3600');assert.equal(copyCacheControl('max-age=31536000'),'31536000');
 assert.equal(copyCacheControl('no-cache'),undefined);assert.equal(copyCacheControl(null),undefined);
 for(const value of ['private','max-age=1, must-revalidate','max-age=']) assert.throws(()=>copyCacheControl(value),/unsupported-source-cache-control/);
});

test('copies every planned object once, certifies its exact SHA-256 and journals started then certified',async()=>{
 const w=world([path(1),path(2)]);
 const r=await runBackfill([{paths:[path(1),path(2)]}],w.deps);
 assert.equal(r.complete,true);assert.deepEqual(r.reports,[{chunk:0,planned:2,certified:2,skipped:[],failed:[]}]);
 const sha=createHash('sha256').update(body).digest('hex');
 for(const p of [path(1),path(2)]){assert.deepEqual(w.certificates.get(p),{path:p,sha256:sha,bytes:body.length});assert.deepEqual(w.objects.get(p).bytes,body);assert.equal(w.objects.get(p).cacheControl,undefined);}
 assert.deepEqual(w.journal.map(o=>o.state),['started','certified','started','certified']);
});

test('a version change between reading and certifying refuses the object and stops the run before the next chunk',async()=>{
 const w=world([path(1),path(2)]);let reads=0;const read=w.deps.read;
 w.deps.read=async ps=>{const rows=await read(ps);if(ps.length===1&&ps[0]===path(1)&&++reads===2)rows[0].version='v2';return rows;};
 const r=await runBackfill([{paths:[path(1)]},{paths:[path(2)]}],w.deps);
 assert.equal(r.complete,false);assert.equal(r.reports.length,1);assert.equal(r.reports[0].failure,'source-generation-changed');
 assert.equal(w.certificates.size,0);assert.equal(w.events.some(e=>e.endsWith(path(2))),false,'the next chunk never starts');
});

test('a planned object deleted since the inventory is journaled as skipped and the rest of the run continues',async()=>{
 const w=world([path(1),path(2),path(3)]);w.rows.delete(path(2));
 const r=await runBackfill([{paths:[path(1),path(2)]},{paths:[path(3)]}],w.deps);
 assert.equal(r.complete,true);assert.deepEqual(r.reports.map(x=>[x.certified,x.skipped]),[[1,[path(2)]],[1,[]]]);
 assert.deepEqual([...w.certificates.keys()].sort(),[path(1),path(3)].sort());
 assert.deepEqual(w.journal.find(o=>o.path===path(2)),{path:path(2),state:'skipped',code:'source-gone'});
});

test('a present row with unsupported metadata is journaled failed, stops the run, and nothing in its chunk is copied',async()=>{
 const w=world([path(1),path(2)]);w.rows.get(path(2)).cacheControl='private';
 const r=await runBackfill([{paths:[path(1),path(2)]}],w.deps);
 assert.equal(r.complete,false);assert.equal(r.reports[0].failure,'unsupported-source-cache-control');assert.deepEqual(r.reports[0].failed,[path(2)]);
 assert.equal(w.objects.size,0);assert.equal(w.certificates.size,0);assert.deepEqual(w.journal.at(-1),{path:path(2),state:'failed',code:'unsupported-source-cache-control'});
});

test('a rerun reconciles: the same objects certify again without a second write or a new certificate',async()=>{
 const w=world([path(1)]);await runBackfill([{paths:[path(1)]}],w.deps);const cert=w.certificates.get(path(1));
 w.events.length=0;const r=await runBackfill([{paths:[path(1)]}],w.deps);
 assert.equal(r.complete,true);assert.equal(w.certificates.get(path(1)),cert);
 assert.equal(w.events.filter(e=>e.startsWith('put:')).length,0,'a certified rerun verifies without another PUT');
});

test('the journal appends one JSON line per outcome to a private file',async()=>{
 const file=join(mkdtempSync(join(tmpdir(),'r2-journal-')),'journal.jsonl');const record=fsyncJournal(file);
 await record({path:path(1),state:'started'});await record({path:path(1),state:'certified'});
 const lines=readFileSync(file,'utf8').trim().split('\n').map(JSON.parse);
 assert.deepEqual(lines.map(l=>[l.path,l.state]),[[path(1),'started'],[path(1),'certified']]);assert.ok(lines.every(l=>Number.isFinite(Date.parse(l.at))));
 assert.equal(statSync(file).mode&0o777,0o600);
});

test('a missing source still referenced by a meal fails instead of being skipped',async()=>{
 const w=world([path(1)]);w.rows.delete(path(1));w.deps.referenced=async()=>[path(1)];
 const r=await runBackfill([{paths:[path(1)]}],w.deps);
 assert.equal(r.complete,false);assert.equal(r.reports[0].failure,'referenced-source-gone');
 assert.equal(w.journal.some(o=>o.state==='skipped'),false);
});
test('an absent catalog row with source bytes still present is not source-gone',async()=>{
 const w=world([path(1)]);w.rows.delete(path(1));
 w.deps.source.download=async()=>({data:new Blob([body]),error:null});
 const r=await runBackfill([{paths:[path(1)]}],w.deps);
 assert.equal(r.complete,false);assert.equal(r.reports[0].failure,'source-row-missing');
});

test('dry-run metadata admission uses the same size check as copying',()=>{
 const row={path:path(1),version:'v1',size:'10',mimetype:'image/jpeg',cacheControl:'no-cache'};
 for(const size of ['0','-1','1.5',null,'20971521'])assert.throws(()=>sourceMetadata({...row,size}),/unsupported-object-size/);
 assert.equal(sourceMetadata(row).bytes,10);
});
