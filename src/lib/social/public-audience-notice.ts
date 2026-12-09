import type {MealVisibility} from './visibility';
import {abortSignals} from '@/lib/cancellation';
/** A false return is a private audience, never a durable acknowledgement. */
export async function ensurePublicAudienceNotice(audience:MealVisibility|null,show:(signal?:AbortSignal)=>void|Promise<void>,fetcher:typeof fetch=fetch,signal?:AbortSignal):Promise<boolean>{
 if(audience!==null&&audience!=='everyone')return false;
 const read=abortSignals.scope(signal?[signal]:[],8000);
 let value:{needed?:unknown;acknowledged?:unknown};
 try{
  const response=await fetcher('/api/profile/audience-notice'+(audience?'?audience='+audience:''),{cache:'no-store',signal:read.signal});
  if(!response.ok)throw Error('Audience notice unavailable');
  value=await response.json();
 }finally{read.dispose();}
 if(typeof value?.needed!=='boolean'||typeof value?.acknowledged!=='boolean')throw Error('Invalid audience notice');
 if(signal?.aborted)throw Error('Audience notice cancelled');
 if(value.acknowledged)return true;
 if(!value.needed)return false;
 await show(signal);
 if(signal?.aborted)throw Error('Audience notice cancelled');
 const write=abortSignals.scope(signal?[signal]:[],8000);
 try{
  const result=await fetcher('/api/profile/audience-notice',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({shown:true}),signal:write.signal});
  if(!result.ok||(await result.json()).acknowledged!==true)throw Error('Audience notice unconfirmed');
 }finally{write.dispose();}
 return true;
}
export function showPublicAudienceNotice(signal?:AbortSignal):Promise<void>{
 return new Promise((resolve,reject)=>{
  const finish=(error?:Error)=>{clearTimeout(timer);signal?.removeEventListener('abort',aborted);if(error)reject(error);else resolve();};
  const aborted=()=>finish(Error('Audience notice cancelled'));
  const timer=setTimeout(()=>finish(Error('Audience notice was not visible')),8000);
  if(signal?.aborted){aborted();return;}
  signal?.addEventListener('abort',aborted,{once:true});
  window.dispatchEvent(new CustomEvent('public-audience-notice',{detail:{shown:()=>finish(),failed:()=>finish(Error('Audience notice was not visible')),signal}}));
 });
}
