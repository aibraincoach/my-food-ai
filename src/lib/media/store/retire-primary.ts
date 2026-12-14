import 'server-only';
import {createHash} from 'node:crypto';
import type {MediaStore} from './types';
import {mediaPathAllowed} from './types';
import {verifyMediaObject,MediaObjectMismatch} from './verify-object';
export class RetirementIntegrityError extends Error {}

export type RetirementRow={path:string;version:string;size:string|null;mimetype:string|null;cacheControl:string|null;referenced:boolean;protected:boolean};
export type RetirementRecord={path:string;state:'protected'|'uncertified'|'already-gone'|'retiring'|'removed'};
/** One finite primary-only deletion batch. R2 is read and verified, never deleted.
 * Live protection, references and storage generations are read again before removal. */
export async function retireR2PrimaryBatch(paths:readonly string[],deps:{
 inspect(paths:readonly string[]):Promise<RetirementRow[]>;
 certificate(path:string):Promise<{bytes:number;sha256:string}|null>;
 clearRetries(paths:readonly string[]):Promise<void>;
 source:MediaStore;destination:MediaStore;signal:AbortSignal;
 record(record:RetirementRecord):Promise<void>;
}):Promise<{removed:number;protected:number;alreadyGone:number;uncertified:number}>{
 if(paths.length>25||new Set(paths).size!==paths.length||paths.some(path=>!mediaPathAllowed({kind:'service'},path)))throw Error('Invalid retirement batch');
 if(deps.source.principal.kind!=='service'||deps.destination.principal.kind!=='service')throw Error('Retirement requires service principals');
 deps.signal.throwIfAborted();
 const rows=new Map((await deps.inspect(paths)).map(row=>[row.path,row]));
 const selected:RetirementRow[]=[];let protectedCount=0,alreadyGone=0,uncertified=0;
 for(const path of paths){
  const row=rows.get(path);
  if(!row){await deps.clearRetries([path]);await deps.record({path,state:'already-gone'});alreadyGone++;continue;}
  if(typeof row.protected!=='boolean'||typeof row.referenced!=='boolean')throw Error('Invalid retirement reference state');
  if(row.protected){await deps.record({path,state:'protected'});protectedCount++;continue;}
  if(!row.version)throw new RetirementIntegrityError('Storage generation is missing');
  const certificate=await deps.certificate(path);
  if(!certificate){await deps.record({path,state:'uncertified'});uncertified++;continue;}
  {
   const bytes=row.size!==null&&/^\d+$/.test(row.size)?Number(row.size):NaN;
   if(!Number.isSafeInteger(bytes)||bytes<1||bytes>20*1024*1024)throw new RetirementIntegrityError('Unsupported retirement source size');
   const source=await deps.source.get(path,{maxBytes:bytes,signal:deps.signal});
   if(source.error){if(source.error.kind==='missing')throw new RetirementIntegrityError('Primary retirement source is missing');throw Error('Primary retirement source is unreadable');}
   const body=new Uint8Array(await source.data.arrayBuffer());
   if(body.byteLength!==bytes)throw new RetirementIntegrityError('Primary retirement source size changed');
   const expected={bytes,sha256:createHash('sha256').update(body).digest('hex')};
   if(certificate.bytes!==bytes||certificate.sha256!==expected.sha256)throw new RetirementIntegrityError('Certified primary bytes changed');
   const result=await verifyMediaObject(deps.destination,{owner:path.split('/')[0],path,bytes:expected.bytes,sha256:expected.sha256},'mirror',deps.signal);
   if(result.error){if(result.error instanceof MediaObjectMismatch||result.error.kind==='missing')throw new RetirementIntegrityError('Certified R2 bytes are not verified');throw Error('R2 verification unavailable');}
  }
  selected.push(row);
 }
 if(!selected.length)return{removed:0,protected:protectedCount,alreadyGone,uncertified};
 const current=new Map((await deps.inspect(selected.map(r=>r.path))).map(row=>[row.path,row]));
 for(const row of selected){
  const latest=current.get(row.path);
  if(!latest||(['version','size','mimetype','cacheControl','referenced','protected'] as const).some(key=>latest[key]!==row[key]))throw Error('Retirement references, protection or generation changed');
  await deps.record({path:row.path,state:'retiring'});
 }
 deps.signal.throwIfAborted();
 const result=await deps.source.remove(selected.map(row=>row.path));
 if(result.error)throw Error('Primary retirement failed');
 if((await deps.inspect(selected.map(row=>row.path))).length)throw Error('Primary retirement read-back failed');
 await deps.clearRetries(selected.map(row=>row.path));
 for(const row of selected)await deps.record({path:row.path,state:'removed'});
 return{removed:selected.length,protected:protectedCount,alreadyGone,uncertified};
}

/** One damaged retry must not prevent unrelated staging from retiring. */
export async function sweepR2PrimaryBatch(paths:readonly string[],deps:Parameters<typeof retireR2PrimaryBatch>[1]&{
 failRetry(path:string,error:string):Promise<void>;
}) {
 if(paths.length>25)throw Error('Invalid sweep batch');
 const total={removed:0,failed:0};
 for(const path of paths){
  if(deps.signal.aborted)break;
  try{
   const result=await retireR2PrimaryBatch([path],deps);
   if(result.uncertified)throw new RetirementIntegrityError('Staging certificate is missing');
   total.removed+=result.removed;
  }catch(error){
   if(!(error instanceof RetirementIntegrityError))break;
   await deps.failRetry(path,error instanceof Error?error.message:'Staging retirement failed');total.failed++;
  }
 }
 return total;
}

export function retirementSizeClass(size:string|null):'eligible'|'unknown-size'|'unsupported-size' {
 if(size===null||!/^\d+$/.test(size)||!Number.isSafeInteger(Number(size)))return 'unknown-size';
 return Number(size)<1||Number(size)>20*1024*1024?'unsupported-size':'eligible';
}
