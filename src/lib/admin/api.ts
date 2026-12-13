import {abortSignals} from '@/lib/cancellation';
import {ADMIN_HEADERS} from './headers';
export {ADMIN_HEADERS} from './headers';
export function adminDenied(){return new Response('Not found',{status:404,headers:{...ADMIN_HEADERS,'Content-Type':'text/plain; charset=utf-8'}});}
export async function adminApi(request:Request,read:(signal:AbortSignal)=>Promise<unknown>){const scope=abortSignals.scope([request.signal],8000);let listener:(()=>void)|undefined;try{const closed=new Promise<never>((_,reject)=>{listener=()=>reject(Error('Unavailable'));if(scope.signal.aborted)listener();else scope.signal.addEventListener('abort',listener,{once:true});});return Response.json(await Promise.race([read(scope.signal),closed]),{headers:ADMIN_HEADERS});}catch{return adminDenied();}finally{if(listener)scope.signal.removeEventListener('abort',listener);scope.abort();scope.dispose();}}
