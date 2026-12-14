import 'server-only';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import {MAX_ORIGINAL_PHOTO_PIXELS} from '../../src/lib/media/photo-limits';
import type {JournalOutcome} from './r2-backfill-operator';
import {createHash} from 'node:crypto';
import {resizeSharpPhoto,MAX_ORIGINAL_SOURCE_BYTES} from '../../src/lib/posts/feed-photo';
import {storedPhotoPath} from '../../src/lib/posts/stored-photo-paths';
import {dualWriteMediaStore} from '../../src/lib/media/store/dual-write';
import {verifyMediaObject} from '../../src/lib/media/store/verify-object';
import type {MediaStore} from '../../src/lib/media/store/types';
import type {CopyCatalog} from './r2-backfill-executor';
import {BACKFILL_OBJECT_LIMIT,BACKFILL_BYTE_LIMIT} from './r2-backfill-limits.mjs';

// Partition by original, so no two slices read/generate the same photo.
export function variantSlice(original:string):number{return createHash('sha256').update(original).digest().readUInt32BE(0)%4;}

export type VariantEntry={original:string;width:number};
/** One finite chunk, one original buffer and one encoder at a time. Journals
 * are evidence; a resume must verify the actual R2 bytes and certificate. */
export async function generateVariantBatch(entries:readonly VariantEntry[],deps:{
 primary:MediaStore;r2:MediaStore;catalog:CopyCatalog;
 fence(original:string,signal:AbortSignal):Promise<void>;
 record(row:JournalOutcome):Promise<void>;signal:AbortSignal;
}):Promise<{certified:number;alreadyCertified:number;unsupported:number;bytes:number}> {
 assert.equal(deps.primary.principal.kind,'service');assert.equal(deps.r2.principal.kind,'service');
 assert.ok(entries.length<=BACKFILL_OBJECT_LIMIT,'Variant chunk exceeds 25 objects');
 const paths=entries.map(e=>storedPhotoPath(e.original,e.width));
 assert.equal(new Set(paths).size,paths.length,'Duplicate variant');
 const unsupportedOriginals=new Map<string,string>();let unsupported=0;
 const writer=dualWriteMediaStore(deps.primary,deps.r2);let cachedOriginal='',source:Buffer|undefined,certified=0,alreadyCertified=0,total=0;
 for(const [index,entry]of entries.entries()){
  const path=paths[index];
  try{
   deps.signal.throwIfAborted();await deps.record({path,state:'started'});await deps.fence(entry.original,deps.signal);
   const unsupportedSha=unsupportedOriginals.get(entry.original);if(unsupportedSha){await deps.record({path,state:'skipped',code:'unsupported-original',original:entry.original,sha256:unsupportedSha});unsupported++;continue;}
   const prior=await deps.catalog.read(path,deps.signal);
   if(prior){
    const verified=await verifyMediaObject(deps.r2,{owner:path.split('/')[0],...prior},'mirror',deps.signal);
    if(verified.error)throw new Error('Previously certified variant is missing or changed',{cause:verified.error});
    alreadyCertified++;await deps.record({path,state:'certified',code:'already-certified'});continue;
   }
   if(cachedOriginal!==entry.original){
    const original=await deps.catalog.read(entry.original,deps.signal);assert.ok(original,'Original has no R2 certificate');
    const read=await deps.r2.get(entry.original,{maxBytes:MAX_ORIGINAL_SOURCE_BYTES,signal:deps.signal});
    if(read.error)throw new Error('Original read failed',{cause:read.error});
    const response=read.data;assert.ok(response.ok&&response.body,'Original source unavailable');
    assert.ok(Number(response.headers.get('content-length'))<=MAX_ORIGINAL_SOURCE_BYTES,'Original source too large');
    const reader=response.body.getReader(),chunks:Uint8Array[]=[];let bytes=0;
    try{for(;;){deps.signal.throwIfAborted();const part=await reader.read();if(part.done)break;bytes+=part.value.length;assert.ok(bytes<=MAX_ORIGINAL_SOURCE_BYTES,'Original source too large');chunks.push(part.value);}}finally{await reader.cancel().catch(()=>{});}
    source=Buffer.concat(chunks);
    assert.equal(source.length,original.bytes,'Original size changed');assert.equal(createHash('sha256').update(source).digest('hex'),original.sha256,'Original SHA changed');
    cachedOriginal=entry.original;
    // Only a proven decoder refusal is exempt. Certificate mismatches, network,
    // memory, timeout and all other errors remain hard failures.
    let invalid=false;
    try{const metadata=await sharp(source,{limitInputPixels:MAX_ORIGINAL_PHOTO_PIXELS,failOn:'error'}).metadata();invalid=metadata.format!=='jpeg';}
    catch(error){if(isDecodeRefusal(error))invalid=true;else throw error;}
    if(invalid){unsupportedOriginals.set(entry.original,original.sha256);await deps.record({path,state:'skipped',code:'unsupported-original',original:entry.original,sha256:original.sha256});unsupported++;continue;}

   }
   // An existing primary object is the immutable serving winner. Keep its
   // bytes instead of requiring today's encoder to reproduce an older build.
   const existing=await deps.primary.get(path,{maxBytes:MAX_ORIGINAL_SOURCE_BYTES,signal:deps.signal});
   let output:Buffer;
   if(existing.error){if(existing.error.kind!=='missing')throw new Error('Primary variant read failed',{cause:existing.error});try{output=await resizeSharpPhoto(source!,entry.width);}catch(error){if(!isDecodeRefusal(error))throw error;const sha256=createHash('sha256').update(source!).digest('hex');unsupportedOriginals.set(entry.original,sha256);await deps.record({path,state:'skipped',code:'unsupported-original',original:entry.original,sha256});unsupported++;continue;}}
   else{const response=existing.data;assert.ok(Number(response.headers.get('content-length'))<=MAX_ORIGINAL_SOURCE_BYTES,'Primary variant too large');const reader=response.body?.getReader();assert.ok(reader,'Primary variant has no body');const chunks:Uint8Array[]=[];let bytes=0;
    try{for(;;){deps.signal.throwIfAborted();const part=await reader.read();if(part.done)break;bytes+=part.value.length;assert.ok(bytes<=MAX_ORIGINAL_SOURCE_BYTES,'Primary variant too large');chunks.push(part.value);}}finally{await reader.cancel().catch(()=>{});}
    output=Buffer.concat(chunks);assert.equal(output.toString('ascii',0,4),'RIFF','Primary variant is not WebP');assert.equal(output.toString('ascii',8,12),'WEBP','Primary variant is not WebP');
   }
   total+=output.length;
   assert.ok(total<=BACKFILL_BYTE_LIMIT,'Variant chunk exceeds 64 MiB');
   deps.signal.throwIfAborted();await deps.fence(entry.original,deps.signal);
   const write=await writer.put(path,output,{contentType:'image/webp',cacheControl:'31536000',upsert:false});
   if(write.error)throw new Error('Immutable variant write or verification failed',{cause:write.error});
   await deps.fence(entry.original,deps.signal);deps.signal.throwIfAborted();
   const certificate={path,bytes:output.length,sha256:createHash('sha256').update(output).digest('hex')};
   // dualWriteMediaStore verifies SHA/size on BOTH stores before returning.
   await deps.catalog.insert(certificate,deps.signal);
   const saved=await deps.catalog.read(path,deps.signal);assert.deepEqual(saved,certificate,'Variant certificate read-back differs');
   await deps.record({path,state:'certified'});certified++;
  }catch(error){await deps.record({path,state:'failed',code:deps.signal.aborted?'aborted':'variant-generation-failed'});throw error;}
 }
 return{certified,alreadyCertified,unsupported,bytes:total};
}

function isDecodeRefusal(error:unknown):boolean{return error instanceof Error&&/^(Input buffer contains unsupported image format|VipsJpeg:|jpegload_buffer:)|Premature end of JPEG|Corrupt JPEG data|Invalid JPEG file structure/.test(error.message);}
