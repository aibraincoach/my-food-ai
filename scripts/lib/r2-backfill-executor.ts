import 'server-only';
import {createHash} from 'node:crypto';
import type {SupabaseClient} from '@supabase/supabase-js';
import {verifyMediaObject} from '../../src/lib/media/store/verify-object';
import {mirrorLoadedMedia} from '../../src/lib/media/store/dual-write';
import {mediaPathAllowed, validMediaCacheControl, type MediaStore} from '../../src/lib/media/store/types';
import {BACKFILL_OBJECT_LIMIT,BACKFILL_BYTE_LIMIT,BACKFILL_MAX_OBJECT_BYTES,BACKFILL_ADMISSION_MS} from './r2-backfill-limits.mjs';
export {BACKFILL_OBJECT_LIMIT,BACKFILL_BYTE_LIMIT,BACKFILL_ADMISSION_MS} from './r2-backfill-limits.mjs';

export type CopyEntry={path:string;bytes:number;sha256:string;generation:string;contentType:string;cacheControl?:string};
export type CopyCertificate=Pick<CopyEntry,'path'|'bytes'|'sha256'>;
export type CopyOutcome={path:string;state:'started'|'certified'|'failed';code?:string};
export interface CopyCatalog {
 read(path:string,signal:AbortSignal):Promise<CopyCertificate|null>;
 insert(copy:CopyCertificate,signal:AbortSignal):Promise<void>;
}
export class BackfillRefusal extends Error {
 constructor(readonly code:string){super(code);}
}
const same=(a:CopyCertificate,b:CopyCertificate)=>a.path===b.path&&a.bytes===b.bytes&&a.sha256===b.sha256;
function refuse(condition:unknown,code:string):asserts condition{if(!condition)throw new BackfillRefusal(code);}

/** Service-only catalog adapter. Never UPDATE, upsert or delete a certificate.
 * An insert error (including lost acknowledgement) is reconciled by an exact
 * read. A conflicting row remains unchanged and stops this batch.
 */
export function r2CopyCatalog(db:SupabaseClient):CopyCatalog {
 const read:CopyCatalog['read']=async(path,signal)=>{
  const {data,error}=await db.from('media_r2_copy').select('path,bytes,sha256').eq('path',path).abortSignal(signal).maybeSingle();
  if(error)throw new BackfillRefusal('catalog-read-failed');
  if(data!==null&&(data.path!==path||!Number.isSafeInteger(data.bytes)||data.bytes<1||!/^[a-f0-9]{64}$/.test(data.sha256)))throw new BackfillRefusal('invalid-certificate');
  return data;
 };
 return{read,async insert(copy,signal){
  let accepted=false;
  try{const {error}=await db.from('media_r2_copy').insert(copy).abortSignal(signal);accepted=!error;}catch{/* Unknown acknowledgement is resolved by reading the exact key below. */}
  signal.throwIfAborted();
  const actual=await read(copy.path,signal);
  if(!actual||!same(actual,copy))throw new BackfillRefusal(accepted?'catalog-readback-mismatch':'catalog-insert-unresolved');
 }};
}

async function sourceBytes(source:MediaStore,entry:CopyEntry,signal:AbortSignal):Promise<Uint8Array>{
 const result=await source.get(entry.path,{maxBytes:entry.bytes,signal});
 if(result.error)throw new BackfillRefusal('source-read-failed');
 const response=result.data;
 // The operator snapshot supplies this metadata; do not silently substitute it.
 // Cache metadata comes from storage.objects: Supabase's authenticated read
 // answers with its own cache-control header ('private, no-cache',
 // 'private, max-age=898, must-revalidate'), never the object's stored value.
 if(response.headers.get('content-type')!==entry.contentType||response.headers.get('content-encoding')){
  await response.body?.cancel();throw new BackfillRefusal('source-metadata-changed');
 }
 const reader=response.body?.getReader();if(!reader)throw new BackfillRefusal('source-body-missing');
 const chunks:Uint8Array[]=[],hash=createHash('sha256');let size=0;
 const abort=()=>{void reader.cancel(signal.reason).catch(()=>{});};signal.addEventListener('abort',abort,{once:true});
 try{
  for(;;){signal.throwIfAborted();const part=await reader.read();signal.throwIfAborted();if(part.done)break;size+=part.value.byteLength;if(size>entry.bytes)throw new BackfillRefusal('source-size-changed');hash.update(part.value);chunks.push(part.value);}
  if(size!==entry.bytes||hash.digest('hex')!==entry.sha256)throw new BackfillRefusal('source-bytes-changed');
  const body=new Uint8Array(size);let offset=0;for(const chunk of chunks){body.set(chunk,offset);offset+=chunk.byteLength;}return body;
 }finally{signal.removeEventListener('abort',abort);await reader.cancel().catch(()=>{});}
}

/** One sequential, finite chunk. No inventory scan, credentials, scheduling,
 * serving switch, source retirement or object deletion is hidden here.
 *
 * The operator must obtain the complete private inventory/reference snapshot,
 * check live writer/policy state, then provide a real generation fence. The
 * fence MUST refuse until source updates are impossible (including outstanding
 * capabilities), and must recheck the selected path's generation/reference.
 * A supplied old timestamp or deployment SHA alone is not such evidence.
 * This is an internal service function, never an authenticated HTTP surface.
 *
 * record() durably appends/fsyncs a private per-object journal. On resume the
 * journal is an audit record, not authority to skip byte/catalog verification.
 * Deadline bounds admission/certification; an in-flight store PUT finishes under
 * its own adapter timeout. It is not promised to obey the caller abort signal.
 */
export async function executeR2CopyBatch(entries:readonly CopyEntry[],options:{
 source:MediaStore;destination:MediaStore;catalog:CopyCatalog;
 fence(entry:CopyEntry,signal:AbortSignal):Promise<void>;
 record(outcome:CopyOutcome):Promise<void>;signal:AbortSignal;
}):Promise<{complete:boolean;certified:number;remaining:string[];failure?:string;cacheControlDiffered?:number}>{
 refuse(options.source.principal.kind==='service'&&options.destination.principal.kind==='service','service-principals-required');
 refuse(entries.length<=BACKFILL_OBJECT_LIMIT,'batch-object-limit');
 let total=0;const paths=new Set<string>();
 // Validate the whole selected chunk before any network I/O or writes.
 for(const e of entries){
  refuse(mediaPathAllowed({kind:'service'},e.path)&&!e.path.includes('%')&&e.path.length<=1024&&!paths.has(e.path),'invalid-or-duplicate-path');paths.add(e.path);
  refuse(Number.isSafeInteger(e.bytes)&&e.bytes>=1&&e.bytes<=BACKFILL_MAX_OBJECT_BYTES,'unsupported-object-size');
  refuse(/^[a-f0-9]{64}$/.test(e.sha256)&&typeof e.generation==='string'&&e.generation.length>0&&e.generation.length<=1024,'invalid-source-descriptor');
  refuse(typeof e.contentType==='string'&&/^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/i.test(e.contentType)&&validMediaCacheControl(e.cacheControl),'unsupported-source-metadata');
  total+=e.bytes;refuse(total<=BACKFILL_BYTE_LIMIT,'batch-byte-limit');
 }
 const signal=AbortSignal.any([options.signal,AbortSignal.timeout(BACKFILL_ADMISSION_MS)]);let certified=0,cacheControlDiffered=0;
 for(const entry of entries){
  try{
   signal.throwIfAborted();await options.record({path:entry.path,state:'started'});
   await options.fence(entry,signal);signal.throwIfAborted();
   const prior=await options.catalog.read(entry.path,signal);
   if(prior&&!same(prior,entry))throw new BackfillRefusal('certificate-conflict');
   const bytes=await sourceBytes(options.source,entry,signal);signal.throwIfAborted();
   const before=await options.destination.get(entry.path,{maxBytes:entry.bytes,signal});
   if(before.error&&before.error.kind!=='missing')throw new BackfillRefusal('destination-preflight-unavailable');
   const preExisting=!before.error;if(!before.error)await before.data.body?.cancel();
   // The exact source bytes are sent once; create-only reconciliation verifies
   // equal pre-existing bytes and rejects a different immutable winner.
   if(prior){
    const verified=await verifyMediaObject(options.destination,{owner:entry.path.split('/')[0],...prior},'mirror',signal);
    if(verified.error){
     if(verified.error.kind!=='missing')throw new BackfillRefusal('destination-unverified');
     // A certificate proves which bytes to restore, while the primary still exists.
     const repaired=await mirrorLoadedMedia(options.source,options.destination,entry.path,bytes,{contentType:entry.contentType,cacheControl:entry.cacheControl,upsert:false});
     if(repaired.error)throw new BackfillRefusal('destination-repair-failed');
    }
   }else{
    const copied=await mirrorLoadedMedia(options.source,options.destination,entry.path,bytes,{contentType:entry.contentType,cacheControl:entry.cacheControl,upsert:false});
    if(copied.error)throw new BackfillRefusal(copied.error.kind==='exists'?'destination-conflict':'destination-unverified');
   }
   signal.throwIfAborted();const metadata=await options.destination.get(entry.path,{maxBytes:entry.bytes,signal});
   if(metadata.error)throw new BackfillRefusal('destination-metadata-unavailable');
   const metadataMatches=metadata.data.headers.get('content-type')===entry.contentType&&!metadata.data.headers.get('content-encoding');
   const actualCache=metadata.data.headers.get('cache-control');
   const cacheDiffers=actualCache!==(entry.cacheControl===undefined?null:'max-age='+entry.cacheControl);
   const cacheAcceptable=!cacheDiffers||(preExisting&&actualCache===null);
   await metadata.data.body?.cancel();if(!metadataMatches||!cacheAcceptable)throw new BackfillRefusal('destination-metadata-conflict');
   signal.throwIfAborted();await options.fence(entry,signal);signal.throwIfAborted();
   if(!prior)await options.catalog.insert({path:entry.path,sha256:entry.sha256,bytes:entry.bytes},signal);
   signal.throwIfAborted();const published=await options.catalog.read(entry.path,signal);
   if(!published||!same(published,entry))throw new BackfillRefusal('certificate-final-readback-mismatch');
   signal.throwIfAborted();await options.record({path:entry.path,state:'certified',...(cacheDiffers?{code:'cache-control-differs'}:{})});certified++;if(cacheDiffers)cacheControlDiffered++;
  }catch(error){
   const code=error instanceof BackfillRefusal?error.code:signal.aborted?'aborted':'operation-failed';
   // Failure to persist the journal itself rejects the operation. It cannot be
   // reported as a completed batch even if the last certificate committed.
   await options.record({path:entry.path,state:'failed',code});
   return{complete:false,certified,remaining:entries.slice(certified).map(e=>e.path),failure:code,...(cacheControlDiffered?{cacheControlDiffered}:{})};
  }
 }
 return{complete:true,certified,remaining:[],...(cacheControlDiffered?{cacheControlDiffered}:{})};
}
