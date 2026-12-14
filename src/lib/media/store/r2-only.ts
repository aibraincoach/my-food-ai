import {dualWriteMediaStore,mirrorLoadedMedia} from './dual-write';
import {MediaFailure,type MediaStore} from './types';
import {encodeMediaCursor,decodeMediaCursor} from './cursor';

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

/** Cleanup walks both stores, one bounded page at a time. R2 first finds
 * derivatives that never existed on Supabase; primary finds unexpired stages. */
export function r2CleanupMediaStore(primary:MediaStore,r2:MediaStore):MediaStore {
 const dual=dualWriteMediaStore(primary,r2);
 return {...dual,async list(directory,options){
  try{
   const state=options.cursor?decodeMediaCursor(options.cursor):{side:'r2',directory,cursor:null};
   if(state.directory!==directory||!['r2','primary'].includes(String(state.side))||(state.cursor!==null&&typeof state.cursor!=='string'))throw Error('Invalid cleanup cursor');
   const result=await (state.side==='r2'?r2:primary).list(directory,{limit:options.limit,cursor:state.cursor??undefined} as {limit:number;cursor?:string});
   if(result.error)return result;
   const next=result.data.nextCursor;
   return {data:{entries:result.data.entries,nextCursor:next?encodeMediaCursor({...state,cursor:next}):state.side==='r2'?encodeMediaCursor({side:'primary',directory,cursor:null}):null},error:null};
  }catch{return {data:null,error:new MediaFailure('failed','Invalid cleanup listing cursor')};}
 }};
}
