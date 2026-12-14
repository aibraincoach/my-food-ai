// node --env-file=<private env> --import ./scripts/lib/server-only.mjs --import tsx scripts/r2-pregen-variants.mts <private journal dir> [--execute] [--resume] [--slice 0|1|2|3]
// Dry-run by default. Execute admits one <=25-variant chunk; repeat --resume
// after checking each result. One original/encoder at a time; no deletes/upserts.
import assert from 'node:assert/strict';
import {mkdirSync,existsSync,readFileSync} from 'node:fs';
import {join} from 'node:path';
import {S3Client,ListObjectsV2Command} from '@aws-sdk/client-s3';
import {createAdminClient} from '../src/lib/supabase/admin';
import {serviceMediaStore} from '../src/lib/media/store/supabase-server';
import {configuredR2MediaStore} from '../src/lib/media/store/write-server';
import {STORED_PHOTO_WIDTHS,storedPhotoPath} from '../src/lib/posts/stored-photo-paths';
import {r2CopyCatalog} from './lib/r2-backfill-executor';
import {fsyncJournal} from './lib/r2-backfill-operator';
import {generateVariantBatch,variantSlice} from './lib/r2-variant-pregen';
import {psqlRead} from './lib/psql-read.mjs';
import {disposalTarget as operatorTarget} from './lib/r2-disposal-target.mjs';

const [directory,...flags]=process.argv.slice(2);
const sliceIndex=flags.indexOf('--slice');let slice:number|undefined;
if(sliceIndex!==-1){assert.match(flags[sliceIndex+1]??'',/^[0-3]$/,'Slice must be 0,1,2,3');slice=Number(flags[sliceIndex+1]);flags.splice(sliceIndex,2);}
assert.ok(directory&&flags.every(f=>['--execute','--resume'].includes(f))&&new Set(flags).size===flags.length,'Usage: r2-pregen-variants.mts <private journal dir> [--execute] [--resume] [--slice 0|1|2|3]');
const target=operatorTarget(process.env),journal=join(directory,'journal.jsonl');
assert.ok(flags.includes('--resume')||!existsSync(journal)||!readFileSync(journal,'utf8').trim(),'Non-empty journal requires --resume');
const originalSql="select coalesce(json_agg(t),'[]') from (select distinct on (m.storage_path) m.storage_path as path,o.version,p.id as post_id,p.status from post_media m join posts p on p.id=m.post_id left join storage.objects o on o.bucket_id='media' and o.name=m.storage_path where m.kind='photo' and m.storage_path like '%.jpg' order by m.storage_path,p.id)t;";
const originals=JSON.parse(psqlRead(originalSql)) as {path:string;version:string;post_id:string;status:string}[];
const certificates=new Map<string,{path:string;bytes:number;sha256:string}>(JSON.parse(psqlRead("select coalesce(json_agg(t),'[]') from (select path,bytes,sha256 from media_r2_copy)t;")).map((r:{path:string;bytes:number;sha256:string})=>[r.path,r]));
const r2Objects=new Map<string,number>(),listing=new S3Client({region:'auto',endpoint:process.env.R2_ENDPOINT?.trim()||'https://'+process.env.R2_ACCOUNT_ID+'.r2.cloudflarestorage.com',credentials:{accessKeyId:process.env.R2_ACCESS_KEY_ID!,secretAccessKey:process.env.R2_SECRET_ACCESS_KEY!},maxAttempts:1});
try{let token:string|undefined;do{const result=await listing.send(new ListObjectsV2Command({Bucket:process.env.R2_BUCKET,MaxKeys:1000,ContinuationToken:token}),{abortSignal:AbortSignal.timeout(20000)});for(const row of result.Contents??[])if(row.Key)r2Objects.set(row.Key,row.Size??-1);token=result.NextContinuationToken;}while(token);}finally{listing.destroy();}
const selectedOriginals=originals.filter(o=>slice===undefined||variantSlice(o.path)===slice);
const entries=selectedOriginals.flatMap(o=>STORED_PHOTO_WIDTHS.map(width=>({original:o.path,width})));
for(const entry of entries){const path=storedPhotoPath(entry.original,entry.width),certificate=certificates.get(path);if(certificate)assert.equal(r2Objects.get(path),certificate.bytes,'Certified R2 variant is missing or changed: '+path);}
const unsupportedRows=existsSync(journal)?readFileSync(journal,'utf8').trim().split('\n').filter(Boolean).map(line=>JSON.parse(line)).filter(row=>row.state==='skipped'&&row.code==='unsupported-original'):[];
const unsupportedOriginals=new Map<string,string>();for(const row of unsupportedRows){assert.equal(certificates.get(row.original)?.sha256,row.sha256,'Unsupported original SHA no longer matches its certificate');unsupportedOriginals.set(row.original,row.sha256);}
const eligible=entries.filter(e=>!unsupportedOriginals.has(e.original));
const pending=eligible.filter(e=>!certificates.has(storedPhotoPath(e.original,e.width)));
const missingOriginals=selectedOriginals.filter(o=>!o.version||!r2Objects.has(o.path)||!certificates.has(o.path)).length;
const summary={mode:'dry-run',target,slice:slice??'all',globalOriginals:originals.length,originals:selectedOriginals.length,variants:entries.length,unsupportedOriginals:selectedOriginals.filter(o=>unsupportedOriginals.has(o.path)).map(o=>({...o,sha256:unsupportedOriginals.get(o.path)})),unsupportedWidths:entries.length-eligible.length,missingOriginals,missingByWidth:Object.fromEntries(STORED_PHOTO_WIDTHS.map(width=>[width,selectedOriginals.filter(o=>!unsupportedOriginals.has(o.path)&&!r2Objects.has(storedPhotoPath(o.path,width))).length])),alreadyCertified:eligible.length-pending.length,toCertify:pending.length,presentUncertified:pending.filter(e=>r2Objects.has(storedPhotoPath(e.original,e.width))).length,chunks:Math.ceil(pending.length/25),writes:0};
console.log(JSON.stringify(summary));
if(flags.includes('--execute')){
 assert.equal(missingOriginals,0,'All referenced originals must be certified on R2 first');
 assert.equal(psqlRead("select count(*) from pg_policies where schemaname='storage' and tablename='objects' and cmd in ('UPDATE','ALL');").trim(),'0','Overwrite policies must be absent');
 const healthResponse=await fetch(new URL('/api/health',target.healthOrigin),{cache:'no-store',signal:AbortSignal.timeout(15000)}),health=await healthResponse.json();
 assert.equal(healthResponse.status,200);assert.equal(health.media?.ok,true);assert.equal(health.media?.writeMode,'dual','Pre-generation requires dual writes');
 const db=createAdminClient(),key=process.env.SUPABASE_SECRET_KEY!,primary=serviceMediaStore(db,{origin:process.env.NEXT_PUBLIC_SUPABASE_URL!,headers:{apikey:key,Authorization:'Bearer '+key}}),r2=await configuredR2MediaStore();
 const controller=new AbortController();for(const event of ['SIGTERM','SIGINT'] as const)process.once(event,()=>controller.abort(Error(event)));
 const signal=AbortSignal.any([controller.signal,AbortSignal.timeout(20*60*1000)]),versions=new Map(originals.map(o=>[o.path,o.version]));
 mkdirSync(directory,{recursive:true,mode:0o700});
 try{
 const result=await generateVariantBatch(pending.slice(0,25),{primary,r2,catalog:r2CopyCatalog(db),signal,record:fsyncJournal(journal),
 async fence(path,signal){signal.throwIfAborted();const rows=JSON.parse(psqlRead("select coalesce(json_agg(t),'[]') from (select o.version from storage.objects o where o.bucket_id='media' and o.name=:'path' and exists(select 1 from post_media m where m.kind='photo' and m.storage_path=o.name))t;",{variables:{path}}));assert.equal(rows.length,1,'Original is no longer referenced');assert.equal(rows[0].version,versions.get(path),'Original generation changed');}});
 console.log(JSON.stringify({mode:'chunk-complete',...result,remaining:pending.length-result.certified-result.alreadyCertified-result.unsupported,complete:pending.length===result.certified+result.alreadyCertified+result.unsupported}));
 await new Promise(resolve=>setTimeout(resolve,1000));
 }finally{r2.close();}
}
