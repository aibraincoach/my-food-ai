// Explicit operator-approved manifest only. Dry-run by default; never a cron sweep.
import assert from 'node:assert/strict';import {readFileSync,existsSync,mkdirSync,openSync,writeSync,fsyncSync,closeSync} from 'node:fs';import {join} from 'node:path';import {createHash} from 'node:crypto';
import {disposalTarget} from './lib/r2-disposal-target.mjs';
import {createAdminClient} from '../src/lib/supabase/admin';import {psqlRead} from './lib/psql-read.mjs';
import {disposalShapeAllowed,disposalInspectSql,disposeObsoleteChunk} from './lib/r2-obsolete-disposal.mjs';import {countR2Copies} from './r2-count-check.mjs';import {r2CountExitCode} from './lib/r2-count-service.mjs';
const [inventoryFile,manifestFile,approvalHash,journalDir,...flags]=process.argv.slice(2);
assert.ok(journalDir&&flags.every(f=>['--dry-run','--execute','--resume'].includes(f))&&new Set(flags).size===flags.length&&!(flags.includes('--dry-run')&&flags.includes('--execute')),'Usage: r2-dispose-obsolete.mts <inventory> <manifest> <approved sha256> <journal dir> [--execute] [--resume]');
const journalFile=join(journalDir,'journal.jsonl');assert.ok(flags.includes('--resume')||!existsSync(journalFile)||readFileSync(journalFile,'utf8').trim()==='','Non-empty disposal journal requires --resume');
const target=disposalTarget(process.env);console.log(JSON.stringify({target}));
const manifestBytes=readFileSync(manifestFile);assert.equal(createHash('sha256').update(manifestBytes).digest('hex'),approvalHash,'Manifest differs from the operator-approved bytes');
const rows=JSON.parse(manifestBytes.toString()),inventory=JSON.parse(readFileSync(inventoryFile,'utf8')),snapshot=new Map(inventory.snapshot.objects.map((r:{path:string})=>[r.path,r]));
assert.ok(Array.isArray(rows)&&rows.length>0);assert.equal(new Set(rows.map(r=>r.path)).size,rows.length);
for(const row of rows){assert.ok(disposalShapeAllowed(row));assert.deepEqual(row,snapshot.get(row.path),'Candidate must be an exact unreferenced inventory row');}
assert.equal(psqlRead("select count(*) from pg_policies where schemaname='storage' and tablename='objects' and cmd in ('UPDATE','ALL');").trim(),'0','Overwrite policies are still present');
const inspect=async(paths:string[])=>JSON.parse(psqlRead(disposalInspectSql(),{variables:{paths:JSON.stringify(paths)}}));
let present=0,deferredRecent=0,admittedBytes=0;for(let i=0;i<rows.length;i+=25){const batch=rows.slice(i,i+25),live=new Map((await inspect(batch.map(r=>r.path))).map((r:{path:string})=>[r.path,r]));for(const row of batch){const actual=live.get(row.path) as typeof row|undefined;if(!actual)continue;if(actual.deferredRecent){deferredRecent++;continue;}assert.equal(actual.referenced,false,'Candidate is now referenced');for(const key of ['id','createdAt','updatedAt','bytes'])assert.equal(String(actual[key]),String(row[key]),'Candidate changed');present++;admittedBytes+=Number(row.bytes);}}
console.log(JSON.stringify({mode:'dry-run',approved:rows.length,present,alreadyAbsent:rows.length-present-deferredRecent,'deferred-recent':deferredRecent,bytes:admittedBytes}));
if(flags.includes('--execute')){
 mkdirSync(journalDir,{recursive:true,mode:0o700});
 const count=await countR2Copies(inventoryFile,['--sha','all','--out',join(journalDir,'pre-disposal-count')]);assert.equal(r2CountExitCode(count),0,'Fresh count gate refused disposal');
 const checkHealth=async()=>{const response=await fetch(new URL('/api/health',target.healthOrigin),{cache:'no-store',signal:AbortSignal.timeout(15000)});assert.equal(response.status,200);const health=await response.json();assert.equal(health.media?.readMode,'r2');assert.equal(health.media?.writeMode,'r2-only');assert.equal(health.media?.ok,true);};await checkHealth();
 const db=createAdminClient();const record=async(row:object)=>{const fd=openSync(join(journalDir,'journal.jsonl'),'a',0o600);try{writeSync(fd,JSON.stringify({...row,at:new Date().toISOString()})+'\n');fsyncSync(fd);}finally{closeSync(fd);}};
 for(let i=0;i<rows.length;i+=25){if(i>0&&i%250===0)await checkHealth();const result=await disposeObsoleteChunk(rows.slice(i,i+25),{inspect,record,remove:async(paths:string[])=>{const result=await db.storage.from('media').remove(paths);if(result.error)throw new Error('Primary disposal refused: '+result.error.message);}});console.log(JSON.stringify({chunk:i/25,...result}));await new Promise(resolve=>setTimeout(resolve,1000));}
 await checkHealth();console.log(JSON.stringify({mode:'complete',health:'ok'}));
}
