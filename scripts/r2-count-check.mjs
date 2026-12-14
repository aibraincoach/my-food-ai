// #1486 step-4 backfill count check (builder2, 2026-12-14). READ-ONLY: Postgres in a read-only transaction,
// R2 by HeadObject/GetObject only. Never writes R2, Supabase or the catalog.
// node backfill-count-check.mjs <checkout> <inventory.json> [--journal j.jsonl] [--sha all|<N sample>] [--out dir] [--inventory-sql f]
// --inventory-sql defaults to <checkout>/scripts/r2-inventory.sql (from #1745); its references CTE decides 'referenced'.
// Inventory: r2-inventory output ({snapshot:{objects:[{path,bytes,mimetype}]}, chunks:[{paths:[]}]}).
// Counts, per planned path:
//   inventory  planned paths (union of chunks[].paths)
//   copied     the object exists on R2 (HeadObject 200)
//   verified   copied AND a media_r2_copy certificate exists AND cert bytes = inventory bytes = R2 size
//              (AND, where --sha re-hashed it, sha256(R2 bytes) = cert sha256)
//   failed     the journal's last line for the path is "failed", or R2/cert disagree (listed by reason)
//   source-gone not on R2, its Supabase object no longer exists, AND the path is no longer referenced (planner ruling
//              on #1745 O1; journal {path,state:'skipped',code:'source-gone'}). A referenced path whose source is gone
//              is FAILED ('referenced-source-gone'): it blocks R2-only.
//   missing    not on R2, source still present, not failed
// Plus live drafts: unpublished upload drafts whose cleanup job is still queued in the future; each expected
// original/feed path is checked against the inventory (a live draft outside the inventory is a gap).
import {createHash} from 'node:crypto';
import {readFileSync,writeFileSync,existsSync,mkdirSync} from 'node:fs';
import {createRequire} from 'node:module';
import {execFileSync} from 'node:child_process';
import {join} from 'node:path';
import {pathToFileURL,fileURLToPath} from 'node:url';
import {tmpdir} from 'node:os';
import {mkdtempSync} from 'node:fs';

/** The serving switch passes only when every planned object is accounted for
 * and no referenced or live-draft object was omitted. Never trust a ready flag. */
export function r2CountExitCode(summary) {
 const fields=['inventory','verified','sourceGone','failed','missing','copiedUncertified','referencedNotCopied','liveDraftPathsNotInInventory'];
 if(fields.some(k=>!Number.isSafeInteger(summary[k])||summary[k]<0))return 1;
 return summary.failed===0&&summary.missing===0&&summary.copiedUncertified===0
  &&summary.referencedNotCopied===0&&summary.liveDraftPathsNotInInventory===0
  &&summary.inventory===summary.verified+summary.sourceGone?0:1;
}

export async function countR2Copies(checkout,inventoryFile,rest=[]) {
const opt=k=>{const i=rest.indexOf(k);return i<0?undefined:rest[i+1];};
const out=opt('--out')??mkdtempSync(join(tmpdir(),'mfa-r2-count-'));
mkdirSync(out,{recursive:true,mode:0o700});
const require=createRequire(join(checkout,'package.json'));
const {S3Client,HeadObjectCommand,GetObjectCommand}=require('@aws-sdk/client-s3');
for(const k of ['R2_ACCOUNT_ID','R2_BUCKET','R2_ACCESS_KEY_ID','R2_SECRET_ACCESS_KEY','SUPABASE_DB_URL'])if(!process.env[k])throw Error('missing env '+k);
const s3=new S3Client({region:'auto',endpoint:`https://${process.env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`,credentials:{accessKeyId:process.env.R2_ACCESS_KEY_ID,secretAccessKey:process.env.R2_SECRET_ACCESS_KEY}});
const Bucket=process.env.R2_BUCKET;
const psql=sql=>execFileSync('psql',[process.env.SUPABASE_DB_URL,'-AtF','\t','-c',sql],{env:{...process.env,PGOPTIONS:'-c default_transaction_read_only=on -c statement_timeout=20000'},maxBuffer:256<<20}).toString().split('\n').filter(Boolean).map(l=>l.split('\t'));

const inv=JSON.parse(readFileSync(inventoryFile,'utf8'));
const {planInventory}=await import(pathToFileURL(join(checkout,'scripts/r2-inventory.mjs')));
const {referencedPathsSql}=await import(pathToFileURL(join(checkout,'scripts/lib/r2-references.mjs')));
const inventorySummary=planInventory(inv.snapshot).summary;
const meta=new Map((inv.snapshot?.objects??[]).map(o=>[o.path,o]));
const planned=[...new Set(inv.chunks.flatMap(c=>c.paths))];
const certs=new Map(psql('select path,bytes,sha256 from public.media_r2_copy').map(([p,b,s])=>[p,{bytes:Number(b),sha256:s}]));
const journal=new Map();
if(opt('--journal')&&existsSync(opt('--journal')))for(const l of readFileSync(opt('--journal'),'utf8').split('\n').filter(Boolean)){const j=JSON.parse(l);journal.set(j.path,j);}
const shaMode=opt('--sha');const shaSet=new Set(shaMode==='all'?planned:shaMode?planned.filter((_,i)=>i%Math.max(1,Math.floor(planned.length/Number(shaMode)))===0).slice(0,Number(shaMode)):[]);

const rows=[];let i=0;
async function one(path){
 const r={path,invBytes:meta.has(path)?Number(meta.get(path).bytes):null,cert:certs.get(path)??null,journal:journal.get(path)?.state??journal.get(path)?.status??null};
 try{const h=await s3.send(new HeadObjectCommand({Bucket,Key:path}));r.r2Bytes=h.ContentLength;r.r2Type=h.ContentType;}
 catch(e){r.r2Bytes=null;if(e?.$metadata?.httpStatusCode!==404)r.r2Error=String(e?.name??e).slice(0,80);}
 if(r.r2Bytes!=null&&shaSet.has(path)){const g=await s3.send(new GetObjectCommand({Bucket,Key:path}));const h=createHash('sha256');for await(const c of g.Body)h.update(c);r.r2Sha=h.digest('hex');}
 const reasons=[];
 if(r.r2Bytes!=null){
  if(!r.cert)reasons.push('no-certificate');
  else{if(r.cert.bytes!==r.r2Bytes)reasons.push('cert-bytes-vs-r2');if(r.r2Sha&&r.r2Sha!==r.cert.sha256)reasons.push('cert-sha-vs-r2');}
  if(r.invBytes!=null&&r.invBytes!==r.r2Bytes)reasons.push('inventory-bytes-vs-r2');
 }
 if(r.r2Error)reasons.push('r2-error');
 r.reasons=reasons;
 r.outcome=r.journal==='failed'?'failed':r.r2Bytes==null?(r.r2Error?'failed':'missing'):reasons.length?(reasons.length===1&&reasons[0]==='no-certificate'?'copied-uncertified':'failed'):'verified';
 rows.push(r);
}
const queue=[...planned];
await Promise.all(Array.from({length:4},async()=>{while(queue.length){await one(queue.shift());if(++i%500===0)console.error(i+'/'+planned.length);}}));

// Source-gone: candidates are rows not on R2 whose Supabase object is gone now (or journaled skipped/source-gone).
const notOnR2=rows.filter(r=>r.r2Bytes==null&&!r.r2Error);
const quote=list=>"array["+list.map(x=>"'"+String(x).replace(/'/g,"''")+"'").join(',')+"]::text[]";
let goneNow=new Set(),stillReferenced=new Set();
if(notOnR2.length){
 for(let i=0;i<notOnR2.length;i+=500){const part=notOnR2.slice(i,i+500).map(r=>r.path);
  const present=new Set(psql(`select name from storage.objects where bucket_id='media' and name = any(${quote(part)})`).map(([n])=>n));
  for(const p of part)if(!present.has(p))goneNow.add(p);}
 // A historical skip never overrides the current source state.
 // A missing metadata row alone is not proof of a source 404.
 for(const path of [...goneNow]){
  const row=rows.find(r=>r.path===path);
  if(!process.env.NEXT_PUBLIC_SUPABASE_URL||!process.env.SUPABASE_SECRET_KEY)throw Error('Source-gone check needs primary service configuration');
  try{
   const url=new URL('/storage/v1/object/authenticated/media/'+path.split('/').map(encodeURIComponent).join('/'),process.env.NEXT_PUBLIC_SUPABASE_URL);
   const response=await fetch(url,{headers:{apikey:process.env.SUPABASE_SECRET_KEY,Authorization:'Bearer '+process.env.SUPABASE_SECRET_KEY},signal:AbortSignal.timeout(15000),redirect:'error'});
   let missing=response.status===404;
   if(response.status===400&&response.body){
    const reader=response.body.getReader(),chunks=[];let size=0;
    try{for(;;){const part=await reader.read();if(part.done)break;size+=part.value.byteLength;if(size>4096)throw Error('Source error exceeds bound');chunks.push(part.value);}
     const bytes=new Uint8Array(size);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.byteLength;}
     missing=String(JSON.parse(new TextDecoder().decode(bytes)).statusCode)==='404';
    }finally{await reader.cancel().catch(()=>{});}
   }else await response.body?.cancel();
   if(!missing){goneNow.delete(path);row.outcome='failed';row.reasons.push('source-missing-not-confirmed');}
  }catch{goneNow.delete(path);row.outcome='failed';row.reasons.push('source-check-failed');}
 }
 if(goneNow.size){
  const gone=[...goneNow];
  for(let i=0;i<gone.length;i+=500){
   const json="'"+JSON.stringify(gone.slice(i,i+500)).replace(/'/g,"''")+"'";
   for(const [p] of psql(referencedPathsSql().replaceAll(":'paths'",json)))stillReferenced.add(p);
  }
 }
}
for(const r of rows){
 if(!goneNow.has(r.path))continue;
 r.sourceGone=true;r.referenced=stillReferenced.has(r.path);
 if(r.referenced){r.reasons.push('referenced-source-gone');r.outcome='failed';}
 else r.outcome='source-gone';
}

// Live drafts: unpublished, cleanup still queued in the future.
const drafts=psql(`select d.id,d.user_id,coalesce(to_jsonb(d)->>'upload_generation',''),coalesce((select string_agg(s->>'position',',') from jsonb_array_elements(d.shots) s),'')
 from public.post_upload_drafts d left join public.jobs j on j.id=d.cleanup_job_id
 where not d.published and (d.cleanup_job_id is null or (j.status='queued' and j.run_after>clock_timestamp()))`);
const plannedSet=new Set(planned);const draftPaths=[];
for(const [id,user,gen,positions] of drafts)for(const p of positions.split(',').filter(Boolean)){const dir=`${user}/${id}/`+(gen?`photos/${gen}/`:'');for(const f of [p+'.jpg',p+'.feed.jpg'])draftPaths.push(dir+f);}

const count=o=>rows.filter(r=>r.outcome===o).length;
const summary={checkedAt:new Date().toISOString(),inventoryFile,inventoryCapturedAt:inv.snapshot?.capturedAt??null,journal:opt('--journal')??null,
 shaRehashed:shaSet.size,
 inventory:planned.length,referencedNotCopied:inventorySummary.referencedNotCopied,copied:rows.filter(r=>r.r2Bytes!=null).length,verified:count('verified'),
 copiedUncertified:count('copied-uncertified'),sourceGone:count('source-gone'),failed:count('failed'),missing:count('missing'),
 balanced:count('verified')+count('source-gone')+count('copied-uncertified')+count('failed')+count('missing')===planned.length,
 r2OnlyReady:inventorySummary.referencedNotCopied===0&&draftPaths.every(p=>plannedSet.has(p))&&count('failed')===0&&count('missing')===0&&count('copied-uncertified')===0&&count('verified')+count('source-gone')===planned.length,
 failedReasons:Object.fromEntries([...new Set(rows.flatMap(r=>r.reasons))].map(k=>[k,rows.filter(r=>r.reasons.includes(k)).length])),
 journalStates:Object.fromEntries([...new Set(rows.map(r=>r.journal).filter(Boolean))].map(k=>[k,rows.filter(r=>r.journal===k).length])),
 certificatesInCatalog:certs.size,certificatesOutsideInventory:[...certs.keys()].filter(p=>!plannedSet.has(p)).length,
 liveDrafts:drafts.length,liveDraftPaths:draftPaths.length,liveDraftPathsNotInInventory:draftPaths.filter(p=>!plannedSet.has(p)).length};
summary.r2OnlyReady=r2CountExitCode(summary)===0;
writeFileSync(join(out,'summary.json'),JSON.stringify(summary,null,1)+'\n');
writeFileSync(join(out,'paths.private.json'),JSON.stringify({rows,liveDraftPathsNotInInventory:draftPaths.filter(p=>!plannedSet.has(p))}),{mode:0o600});
console.log(JSON.stringify(summary,null,1));

// A report is also the serving-switch gate, never an informational success.
process.exitCode=r2CountExitCode(summary);

}

if(process.argv[1]===fileURLToPath(import.meta.url)){
 const [inventoryFile,...rest]=process.argv.slice(2);
 if(!inventoryFile)throw Error('Usage: node --env-file=<private env> scripts/r2-count-check.mjs <inventory.json> [--journal file] [--sha all|N] [--out private-dir]');
 await countR2Copies(fileURLToPath(new URL('..',import.meta.url)),inventoryFile,rest);
}
