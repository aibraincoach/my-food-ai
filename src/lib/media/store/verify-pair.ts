import 'server-only';
import {createHash} from 'node:crypto';
import {mediaPathAllowed,MediaFailure,type MediaStore,type MediaResult} from './types';
import {MAX_ORIGINAL_PHOTO_BYTES} from '../photo-limits';

// Read from the server-owned intent before calling this helper, never from a
// client-supplied key. Persist the returned hash with a revision CAS; publication
// must require every intent in that revision to be verified.
export type MediaObjectIntent = {owner: string; path: string; revision: string; bytes: number; sha256: string};
export type MediaObjectVerification = MediaObjectIntent & {readBytes: number};
export async function verifyMediaObjectPair(primary: MediaStore,mirror: MediaStore,intent: MediaObjectIntent,signal: AbortSignal): Promise<MediaResult<MediaObjectVerification>> {
  const fail=(message: string): MediaResult<MediaObjectVerification> => ({data:null,error:new MediaFailure('failed',message)});
  if (!intent.owner || !intent.revision || !intent.path.startsWith(intent.owner+'/') || !mediaPathAllowed({kind:'user',userId:intent.owner},intent.path)
    || !mediaPathAllowed(primary.principal,intent.path) || !mediaPathAllowed(mirror.principal,intent.path)
    || !Number.isSafeInteger(intent.bytes) || intent.bytes<1 || intent.bytes>MAX_ORIGINAL_PHOTO_BYTES || !/^[a-f0-9]{64}$/.test(intent.sha256)) return fail('Invalid media verification intent');
  let readBytes=0;let side: 'primary'|'mirror'='primary';
  try {
    for (const [name,store] of [['primary',primary],['mirror',mirror]] as const) {
      side=name;
      signal.throwIfAborted();
      const result=await store.get(intent.path,{maxBytes:intent.bytes,signal});
      if (result.error) return {data:null,error:new MediaFailure(result.error.kind,`${side} media verification read failed`,{statusCode:result.error.statusCode,cause:result.error})};
      if (!result.data.body) return fail(`${side} media verification has no body`);
      const reader=result.data.body.getReader(),hash=createHash('sha256');let size=0;
      const abort=()=>{void reader.cancel(signal.reason).catch(()=>{});};
      signal.addEventListener('abort',abort,{once:true});
      try {
        for (;;) {
          signal.throwIfAborted();const part=await reader.read();signal.throwIfAborted();if(part.done)break;
          size+=part.value.byteLength;readBytes+=part.value.byteLength;
          if(size>intent.bytes) return fail(`${side} media verification exceeds expected bytes`);
          hash.update(part.value);
        }
        if(size!==intent.bytes || hash.digest('hex')!==intent.sha256) return fail(`${side} media verification bytes differ from intent`);
      } finally {signal.removeEventListener('abort',abort);await reader.cancel().catch(()=>{});}
    }
    return {data:{...intent,readBytes},error:null};
  } catch(cause) {return {data:null,error:new MediaFailure('failed',`${side} media verification failed`,{cause})};}
}
