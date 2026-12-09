import {abortSignals} from '@/lib/cancellation';
import 'server-only';
import {createHash} from 'node:crypto';
import {mediaPathAllowed,MediaFailure,MAX_MEDIA_REMOVE_BATCH,validMediaCacheControl,type MediaStore,type MediaResult,type MediaWrite} from './types';
import {MAX_ORIGINAL_PHOTO_BYTES} from '../photo-limits';
import {verifyMediaObject,MediaObjectMismatch,type MediaObjectExpectation} from './verify-object';
import {mediaTransferDeadlineMs} from '../photo-limits';

export class DualMediaWriteFailure extends MediaFailure {
  readonly status:number;
  constructor(readonly side:'primary'|'mirror',readonly operation:string,cause:unknown) {
    super(cause&&typeof cause==='object'&&'kind' in cause&&['missing','exists','denied','failed'].includes(String(cause.kind))?cause.kind as MediaFailure['kind']:'failed',`${side} media ${operation} failed`,{cause});
    this.status=this.kind==='denied'?403:this.kind==='missing'?404:this.kind==='exists'?409:503;
  }
}
export function isDualMediaWriteFailure(error:unknown):boolean {
  const seen=new Set();
  for(let value=error;value&&typeof value==='object'&&!seen.has(value);value=(value as {cause?:unknown}).cause){
    if(value instanceof DualMediaWriteFailure)return true;seen.add(value);
  }
  return false;
}
const failure=(side:'primary'|'mirror',operation:string,cause:unknown):{data:null;error:DualMediaWriteFailure}=>({data:null,error:new DualMediaWriteFailure(side,operation,cause)});
const allowed=(store:MediaStore,path:string)=>mediaPathAllowed(store.principal,path);
function expectation(path:string,bytes:Uint8Array):MediaObjectExpectation {
  return{owner:path.split('/')[0],path,bytes:bytes.byteLength,sha256:createHash('sha256').update(bytes).digest('hex')};
}
async function bytesOf(body:Blob|Uint8Array|ArrayBuffer):Promise<Uint8Array>{
  const size=body instanceof Blob?body.size:body.byteLength;
  if(size<1||size>MAX_ORIGINAL_PHOTO_BYTES)throw Error('Invalid media write size');
  return body instanceof Blob?new Uint8Array(await body.arrayBuffer()):body instanceof ArrayBuffer?new Uint8Array(body):body;
}
async function writeAndVerify(store:MediaStore,side:'primary'|'mirror',path:string,bytes:Uint8Array,options:MediaWrite):Promise<MediaResult<{path:string}>> {
  let put:Awaited<ReturnType<MediaStore['put']>>;
  try{put=await store.put(path,bytes,{...options,upsert:false});}catch(cause){put={data:null,error:new MediaFailure('failed','Media write acknowledgement unavailable',{cause})};}
  // A conflict or lost acknowledgement is not proof of a write or a miss.
  // Read this same object and compare bytes; denied/missing requests fail.
  if(put.error&&put.error.kind!=='exists'&&put.error.kind!=='failed')return failure(side,'write',put.error);
  const verified=await verifyMediaObject(store,expectation(path,bytes),side,abortSignals.timeout(mediaTransferDeadlineMs(bytes.byteLength)));
  if(put.error?.kind==='exists'&&verified.error instanceof MediaObjectMismatch)return failure(side,'conflict',new MediaFailure('exists','Existing immutable media bytes differ',{cause:verified.error}));
  if(verified.error)return failure(side,'verify',verified.error.kind==='denied'?verified.error:new MediaFailure('failed','Written object could not be verified',{cause:verified.error}));
  return{data:{path},error:null};
}

// Called only with bytes the worker has already read from the authorized primary
// object. It never downloads the primary again; the same bytes feed the model.
export async function mirrorLoadedMedia(primary:MediaStore,mirror:MediaStore,path:string,body:Uint8Array,options:MediaWrite):Promise<MediaResult<{path:string}>> {
  if(!allowed(primary,path)||!allowed(mirror,path))return failure('primary','scope',Error('Media path outside writer scope'));
  if(!validMediaCacheControl(options.cacheControl))return failure('primary','metadata',Error('Invalid cache-control seconds'));
  try{return await writeAndVerify(mirror,'mirror',path,await bytesOf(body),options);}catch(cause){return failure('mirror','write',cause);}
}

// Reads/signing/listing are the primary's exact methods. Activation constructs
// this wrapper explicitly; an absent or broken mirror is never swallowed.
export function dualWriteMediaStore(primary:MediaStore,mirror:MediaStore):MediaStore {
  const store:MediaStore={...primary,
    async put(path,body,options){
      if(!allowed(primary,path)||!allowed(mirror,path))return failure('primary','scope',Error('Media path outside writer scope'));
      if(!validMediaCacheControl(options.cacheControl))return failure('primary','metadata',Error('Invalid cache-control seconds'));
      try{
        const bytes=await bytesOf(body);
        // Even an upsert request is create-only in dual mode. Equal existing
        // bytes reconcile; different bytes require a new immutable version key.
        const first=await writeAndVerify(primary,'primary',path,bytes,options);
        if(first.error)return first;
        return await writeAndVerify(mirror,'mirror',path,bytes,options);
      }catch(cause){return failure('primary','write',cause);}
    },
    async copy(source,destination){
      if(!allowed(primary,source)||!allowed(primary,destination)||!allowed(mirror,destination))return failure('primary','scope',Error('Media path outside writer scope'));
      try{
        const sourceRead=await primary.get(source,{maxBytes:MAX_ORIGINAL_PHOTO_BYTES,signal:abortSignals.timeout(mediaTransferDeadlineMs(MAX_ORIGINAL_PHOTO_BYTES))});
        if(sourceRead.error)return failure('primary','copy-read',sourceRead.error);
        const cache=sourceRead.data.headers.get('cache-control')?.match(/(?:^|[,\s])max-age=(\d+)(?:$|[,\s])/i)?.[1];
        return await store.put(destination,await sourceRead.data.arrayBuffer(),{contentType:sourceRead.data.headers.get('content-type')??'application/octet-stream',cacheControl:cache,upsert:false});
      }catch(cause){return failure('primary','copy',cause);}
    },
    async remove(paths){
      if(paths.length>MAX_MEDIA_REMOVE_BATCH||paths.some(path=>!allowed(primary,path)||!allowed(mirror,path)))return failure('primary','scope',Error('Invalid media removal batch'));
      if(!paths.length)return{data:null,error:null};
      // Mirror first: if it fails, primary listing still contains the keys for
      // the existing cleanup job's retry. Missing objects are idempotent.
      for(const[side,target]of [['mirror',mirror],['primary',primary]]as const){
        try{const result=await target.remove(paths);if(result.error)return failure(side,'remove',result.error);}catch(cause){return failure(side,'remove',cause);}
      }
      return{data:null,error:null};
    },
  };
  return store;
}
