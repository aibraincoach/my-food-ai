// Read-only serving-switch gate. Requires --sha all for exit 0.
// node --env-file=<private env> scripts/r2-count-check.mjs <inventory.json> --sha all --out <private-dir>
import {createHash} from 'node:crypto';
import {readFileSync,writeFileSync,mkdirSync,mkdtempSync,existsSync} from 'node:fs';
import {createRequire} from 'node:module';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {fileURLToPath} from 'node:url';
import {psqlRead} from './lib/psql-read.mjs';
import {referencedPathsSql} from './lib/r2-references.mjs';
import {reconcileR2,r2CountExitCode} from './lib/r2-count-service.mjs';
export {r2CountExitCode};

// Reviewed private manifest of pre-existing absent references. There is no
// operator-supplied digest override and no exception for a primary object.
const knownMissingSHA256='2ee429ea7e41bc4bf6f3df868b362fb724d4cc3714027a7f8a2f2210ff321193';

export async function countR2Copies(inventoryFile,rest=[]) {
 const opt=k=>{const i=rest.indexOf(k);return i<0?undefined:rest[i+1];};
 const out=opt('--out')??mkdtempSync(join(tmpdir(),'mfa-r2-count-'));
 mkdirSync(out,{recursive:true,mode:0o700});
 const require=createRequire(import.meta.url),{S3Client,HeadObjectCommand,GetObjectCommand}=require('@aws-sdk/client-s3');
 for(const key of ['R2_ACCOUNT_ID','R2_BUCKET','R2_ACCESS_KEY_ID','R2_SECRET_ACCESS_KEY','SUPABASE_DB_URL','SUPABASE_SECRET_KEY','NEXT_PUBLIC_SUPABASE_URL'])if(!process.env[key])throw Error('Missing '+key);
 const s3=new S3Client({region:'auto',endpoint:`https://${process.env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`,credentials:{accessKeyId:process.env.R2_ACCESS_KEY_ID,secretAccessKey:process.env.R2_SECRET_ACCESS_KEY},maxAttempts:1,requestHandler:{connectionTimeout:5000,requestTimeout:15000,throwOnRequestTimeout:true}});
 const Bucket=process.env.R2_BUCKET;
 // psqlRead passes the password through PGPASSWORD, never a process argument.
 const query=sql=>psqlRead(sql,{maxBuffer:64<<20,timeout:25000});
 const tabular=sql=>query(sql).split('\n').filter(Boolean).map(line=>line.split('\t'));
 const inventory=JSON.parse(readFileSync(inventoryFile,'utf8'));
 const live=JSON.parse(query(readFileSync(new URL('./r2-inventory.sql',import.meta.url),'utf8')));
 if(!Array.isArray(live.canonicalPaths))throw Error('Live canonical reference snapshot is missing');
 const manifestFile=process.env.MEDIA_R2_KNOWN_MISSING_FILE;
 const manifest=manifestFile?readFileSync(manifestFile):null;
 if(manifest&&createHash('sha256').update(manifest).digest('hex')!==knownMissingSHA256)throw Error('Known-missing manifest does not match the reviewed SHA-256');
 const knownMissing=manifest?JSON.parse(manifest.toString('utf8')):[];
 const certificates=new Map(tabular('select path,bytes,sha256 from public.media_r2_copy').map(([path,bytes,sha256])=>[path,{bytes:Number(bytes),sha256}]));
 const journal=new Map();
 if(opt('--journal')&&existsSync(opt('--journal')))for(const line of readFileSync(opt('--journal'),'utf8').split('\n').filter(Boolean)){const item=JSON.parse(line);journal.set(item.path,item);}
 const drafts=tabular(`select d.id,d.user_id,coalesce(to_jsonb(d)->>'upload_generation',''),coalesce((select string_agg(s->>'position',',') from jsonb_array_elements(d.shots) s),'')
 from public.post_upload_drafts d left join public.jobs j on j.id=d.cleanup_job_id
 where not d.published and (j.id is null or j.status in ('queued','running'))`);
 const uploaded=new Set([...live.objects,...inventory.snapshot.objects].map(row=>row.path));
 const draftPaths=[];
 for(const [id,user,generation,positions] of drafts)for(const position of positions.split(',').filter(Boolean))for(const suffix of ['.jpg','.feed.jpg']){const path=`${user}/${id}/`+(generation?`photos/${generation}/`:'')+position+suffix;if(uploaded.has(path))draftPaths.push(path);}
 const io={
  async head(path){try{const result=await s3.send(new HeadObjectCommand({Bucket,Key:path}),{abortSignal:AbortSignal.timeout(15000)});return{bytes:result.ContentLength,type:result.ContentType,lastModified:result.LastModified?.toISOString()};}catch(error){throw{status:error?.$metadata?.httpStatusCode};}},
  async hash(path,bytes){
   if(!Number.isSafeInteger(bytes)||bytes<1||bytes>20*1024*1024)throw Error('Unsupported hash size');
   const signal=AbortSignal.timeout(60000),result=await s3.send(new GetObjectCommand({Bucket,Key:path}),{abortSignal:signal}),hash=createHash('sha256');let size=0;
   for await(const chunk of result.Body){signal.throwIfAborted();size+=chunk.byteLength;if(size>bytes)throw Error('R2 size changed');hash.update(chunk);}
   if(size!==bytes)throw Error('R2 size changed');return hash.digest('hex');
  },
  async references(paths){const found=[];for(let i=0;i<paths.length;i+=200)found.push(...psqlRead(referencedPathsSql(),{variables:{paths:JSON.stringify(paths.slice(i,i+200))}}).trim().split('\n').filter(Boolean));return found;},
  async sourcePresent(path){
   const url=new URL('/storage/v1/object/authenticated/media/'+path.split('/').map(encodeURIComponent).join('/'),process.env.NEXT_PUBLIC_SUPABASE_URL);
   const response=await fetch(url,{headers:{apikey:process.env.SUPABASE_SECRET_KEY,Authorization:'Bearer '+process.env.SUPABASE_SECRET_KEY},signal:AbortSignal.timeout(15000),redirect:'error'});
   await response.body?.cancel();return response.status===200;
  },
  async sourceMissing(path){
   const url=new URL('/storage/v1/object/authenticated/media/'+path.split('/').map(encodeURIComponent).join('/'),process.env.NEXT_PUBLIC_SUPABASE_URL);
   const response=await fetch(url,{headers:{apikey:process.env.SUPABASE_SECRET_KEY,Authorization:'Bearer '+process.env.SUPABASE_SECRET_KEY},signal:AbortSignal.timeout(15000),redirect:'error'});
   if(response.status!==400){await response.body?.cancel();return response.status===404;}
   const reader=response.body?.getReader();if(!reader)return false;const chunks=[];let size=0;
   try{for(;;){const part=await reader.read();if(part.done)break;size+=part.value.byteLength;if(size>4096)throw Error('Source error exceeds bound');chunks.push(part.value);}
    const bytes=new Uint8Array(size);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.byteLength;}
    return String(JSON.parse(new TextDecoder().decode(bytes)).statusCode)==='404';
   }finally{await reader.cancel().catch(()=>{});}
  },
 };
 try{
  const r2OnlySince=process.env.MEDIA_R2_ONLY_SINCE;
  const result=await reconcileR2({inventory,live,certificates,journal,draftPaths,hashAll:opt('--sha')==='all',r2OnlySince,knownMissing},io);
  const summary={checkedAt:new Date().toISOString(),inventoryFile,inventoryCapturedAt:inventory.snapshot.capturedAt,liveCapturedAt:live.capturedAt,liveDrafts:drafts.length,r2OnlySince,knownMissingSHA256:manifest?knownMissingSHA256:undefined,...result.summary};
  writeFileSync(join(out,'summary.json'),JSON.stringify(summary,null,1)+'\n',{mode:0o600});
  writeFileSync(join(out,'paths.private.json'),JSON.stringify({rows:result.rows,liveRows:result.liveRows}),{mode:0o600});
  console.log(JSON.stringify(summary,null,1));return summary;
 }finally{s3.destroy();}
}
if(process.argv[1]===fileURLToPath(import.meta.url)){
 const [inventoryFile,...rest]=process.argv.slice(2);
 if(!inventoryFile)throw Error('Usage: scripts/r2-count-check.mjs <inventory.json> --sha all [--journal file] [--out private-dir]');
 process.exitCode=r2CountExitCode(await countR2Copies(inventoryFile,rest));
}
