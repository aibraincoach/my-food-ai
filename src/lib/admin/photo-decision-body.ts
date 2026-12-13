import {authRedirectOrigin} from '@/lib/auth/redirect-origin';
import {adminUuid,record} from './content-projection';

export async function readPhotoDecision(request:Request,signal:AbortSignal):Promise<{action:'release'|'remove';inspectionId:string}>{
 if(!authRedirectOrigin(request.headers.get('origin'))||request.headers.get('sec-fetch-site')==='cross-site')throw Error('Unavailable');
 const reader=request.body?.getReader();if(!reader)throw Error('Invalid decision');
 const decoder=new TextDecoder('utf-8',{fatal:true});let size=0,text='';
 const abort=()=>{void reader.cancel().catch(()=>{});};
 signal.addEventListener('abort',abort,{once:true});
 try{
  signal.throwIfAborted();
  for(;;){const part=await reader.read();signal.throwIfAborted();if(part.done)break;size+=part.value.byteLength;if(size>4096)throw Error('Decision body exceeds limit');text+=decoder.decode(part.value,{stream:true});}
  text+=decoder.decode();
 }finally{signal.removeEventListener('abort',abort);void reader.cancel().catch(()=>{});}
 const value=record(JSON.parse(text));
 if(Object.keys(value).some(key=>key!=='action'&&key!=='inspectionId')||(value.action!=='release'&&value.action!=='remove')||!adminUuid(value.inspectionId))throw Error('Invalid decision');
 return{action:value.action as 'release'|'remove',inspectionId:value.inspectionId};
}
