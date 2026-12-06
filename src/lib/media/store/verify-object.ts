import 'server-only';
import {createHash} from 'node:crypto';
import {mediaPathAllowed,MediaFailure,type MediaStore,type MediaResult} from './types';
import {MAX_ORIGINAL_PHOTO_BYTES} from '../photo-limits';

// Expected size/hash come from the server writer's bytes (or an original it
// already read from Supabase). This checks stored consistency, not provenance.
export class MediaObjectMismatch extends MediaFailure {
  constructor(message:string){super('failed',message);}
}
export type MediaObjectExpectation = {owner: string; path: string; bytes: number; sha256: string};
export type MediaObjectVerification = MediaObjectExpectation & {readBytes: number};
export async function verifyMediaObject(store: MediaStore,expected: MediaObjectExpectation,side: 'primary'|'mirror',signal: AbortSignal): Promise<MediaResult<MediaObjectVerification>> {
  const fail=(message: string): MediaResult<MediaObjectVerification> => ({data:null,error:new MediaFailure('failed',`${side} ${message}`)});
  if (!expected.owner || !expected.path.startsWith(expected.owner+'/') || !mediaPathAllowed({kind:'user',userId:expected.owner},expected.path)
    || !mediaPathAllowed(store.principal,expected.path) || !Number.isSafeInteger(expected.bytes) || expected.bytes<1
    || expected.bytes>MAX_ORIGINAL_PHOTO_BYTES || !/^[a-f0-9]{64}$/.test(expected.sha256)) return fail('invalid media verification expectation');
  try {
    signal.throwIfAborted();
    const result=await store.get(expected.path,{maxBytes:MAX_ORIGINAL_PHOTO_BYTES,signal});
    if(result.error) return {data:null,error:new MediaFailure(result.error.kind,`${side} media verification read failed`,{statusCode:result.error.statusCode,cause:result.error})};
    // The transport cap bounds any legitimate original, not the attempted
    // write's size: otherwise a larger immutable winner looks like I/O failure.
    const declared=result.data.headers.get('content-length'),encoded=result.data.headers.get('content-encoding');
    if(!encoded&&declared!==null&&/^\d+$/.test(declared)&&Number.isSafeInteger(Number(declared))&&Number(declared)!==expected.bytes){
      await result.data.body?.cancel();
      return {data:null,error:new MediaObjectMismatch(`${side} media verification declared bytes differ from server bytes`)};
    }
    if(!result.data.body) return fail('media verification has no body');
    const reader=result.data.body.getReader(),hash=createHash('sha256');let size=0;
    const abort=()=>{void reader.cancel(signal.reason).catch(()=>{});};
    signal.addEventListener('abort',abort,{once:true});
    try {
      for (;;) {
        signal.throwIfAborted();const part=await reader.read();signal.throwIfAborted();if(part.done)break;
        size+=part.value.byteLength;if(size>expected.bytes) return {data:null,error:new MediaObjectMismatch(`${side} media verification exceeds expected bytes`)};
        hash.update(part.value);
      }
      if(size!==expected.bytes || hash.digest('hex')!==expected.sha256) return {data:null,error:new MediaObjectMismatch(`${side} media verification bytes differ from server bytes`)};
    } finally {signal.removeEventListener('abort',abort);await reader.cancel().catch(()=>{});}
    return {data:{...expected,readBytes:size},error:null};
  } catch(cause) {return {data:null,error:new MediaFailure('failed',`${side} media verification failed`,{cause})};}
}
