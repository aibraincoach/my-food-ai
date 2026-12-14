import {dualWriteMediaStore,mirrorLoadedMedia} from './dual-write';
import type {MediaStore} from './types';

/** Published objects live only on R2. Primary removal remains idempotent so
 * cleanup can also retire uploads staged by the browser. */
export function r2OnlyMediaStore(primary:MediaStore,r2:MediaStore):MediaStore {
 const cleanup=dualWriteMediaStore(primary,r2);
 return {...r2,principal:primary.principal,remove:cleanup.remove,
  async put(path,body,options){
   const bytes=body instanceof Blob?new Uint8Array(await body.arrayBuffer()):body instanceof ArrayBuffer?new Uint8Array(body):body;
   return mirrorLoadedMedia(primary,r2,path,bytes,{...options,upsert:false});
  },
 };
}
