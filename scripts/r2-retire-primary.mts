// Default is dry-run. Execute only after R2-only production checks and a fresh exit-0 count.
// node --env-file=<private env> --import ./scripts/lib/server-only.mjs --import tsx \
//   scripts/r2-retire-primary.mts <inventory.json> <count-summary.json> <private journal dir> [--execute]
import assert from 'node:assert/strict';
import {readFileSync,mkdirSync,openSync,writeSync,fsyncSync,closeSync,writeFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {createAdminClient} from '../src/lib/supabase/admin';
import {retireR2PrimaryBatch,retirementSizeClass,type RetirementRecord} from '../src/lib/media/store/retire-primary';
import {primaryRetirementStores} from '../src/lib/media/store/retire-primary-server';
import {psqlRead} from './lib/psql-read.mjs';
import {planInventory} from './r2-inventory.mjs';
import {r2CountExitCode} from './lib/r2-count-service.mjs';
import {countR2Copies} from './r2-count-check.mjs';

const [inventoryFile,countFile,journalDir,flag]=process.argv.slice(2);
assert.ok(inventoryFile&&countFile&&journalDir&&(flag===undefined||flag==='--execute'||flag==='--dry-run'),'Usage: r2-retire-primary.mts <inventory> <count-summary> <journal dir> [--execute]');
const inventory=JSON.parse(readFileSync(inventoryFile,'utf8')),count=JSON.parse(readFileSync(countFile,'utf8'));
assert.equal(resolve(count.inventoryFile),resolve(inventoryFile),'Count report belongs to another inventory');
assert.equal(count.inventoryCapturedAt,inventory.snapshot.capturedAt,'Inventory changed since the count');
const snapshot=JSON.parse(psqlRead(readFileSync(new URL('./r2-inventory.sql',import.meta.url),'utf8')));
planInventory(snapshot); // Refuse an incomplete inventory before any mutation.
const paths=snapshot.objects.map((row:{path:string})=>row.path),db=createAdminClient(),stores=await primaryRetirementStores(db);
mkdirSync(journalDir,{recursive:true,mode:0o700});
const dry={mode:'dry-run',objects:paths.length,protectedLiveUploads:0,uncertified:0,eligible:0,knownBytes:0,unknownSize:0,unsupportedSize:0};
const eligible:string[]=[],uncertified:string[]=[];
for(let i=0;i<paths.length;i+=25){
 const rows=await stores.inspect(paths.slice(i,i+25));
 for(const row of rows){
  if(row.protected){dry.protectedLiveUploads++;continue;}
  const admission=retirementSizeClass(row.size);
  if(admission==='unknown-size'){dry.unknownSize++;continue;}
  if(admission==='unsupported-size'){dry.unsupportedSize++;continue;}
  if(!await stores.certificate(row.path)){dry.uncertified++;uncertified.push(row.path);continue;}
  eligible.push(row.path);dry.eligible++;
  dry.knownBytes+=Number(row.size);
 }
}
writeFileSync(join(journalDir,'dry-run.json'),JSON.stringify(dry,null,1)+'\n',{mode:0o600});
writeFileSync(join(journalDir,'planned-paths.private.json'),JSON.stringify(eligible),{mode:0o600});
writeFileSync(join(journalDir,'uncertified-paths.private.json'),JSON.stringify(uncertified),{mode:0o600});
console.log(JSON.stringify(dry));
if(flag==='--execute'){
 assert.equal(r2CountExitCode(count),0,'A complete SHA-256 reconciliation is required');
 const fresh=await countR2Copies(inventoryFile,['--sha','all','--out',join(journalDir,'pre-delete-count')]);
 assert.equal(r2CountExitCode(fresh),0,'The live pre-delete reconciliation refused retirement');
 const site=process.env.NEXT_PUBLIC_SITE_URL;assert.ok(site,'Production site URL is required');
 const health=await fetch(new URL('/api/health',site),{signal:AbortSignal.timeout(15000),cache:'no-store'}).then(r=>r.json());
 assert.equal(health.media?.readMode,'r2','Production must serve R2');
 assert.equal(health.media?.writeMode,'r2-only','Production must write R2 only');
 assert.equal(health.media?.ok,true,'Production R2 configuration must be healthy');
 const controller=new AbortController();for(const signal of ['SIGINT','SIGTERM'] as const)process.once(signal,()=>controller.abort());
 const record=async(item:RetirementRecord)=>{
  const fd=openSync(join(journalDir,'journal.jsonl'),'a',0o600);
  try{writeSync(fd,JSON.stringify({...item,at:new Date().toISOString()})+'\n');fsyncSync(fd);}finally{closeSync(fd);}
 };
 let removed=0;
 for(let i=0;i<eligible.length;i+=25){
  const result=await retireR2PrimaryBatch(eligible.slice(i,i+25),{...stores,signal:controller.signal,record});
  removed+=result.removed;console.log(JSON.stringify({chunk:i/25,...result}));
 }
 console.log(JSON.stringify({mode:'execute',removed}));
}
