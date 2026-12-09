import type {MealVisibility} from './visibility';
/** Display first, persist the acknowledgement second, publish only after both. */
export async function ensurePublicAudienceNotice(audience:MealVisibility|null,show:()=>void|Promise<void>,fetcher:typeof fetch=fetch):Promise<void>{
 const signal=AbortSignal.timeout(8000),response=await fetcher('/api/profile/audience-notice'+(audience?'?audience='+audience:''),{cache:'no-store',signal});
 if(!response.ok)throw Error('Audience notice unavailable');const value=await response.json();if(typeof value?.needed!=='boolean')throw Error('Invalid audience notice');
 if(!value.needed)return;
 await show();
 const result=await fetcher('/api/profile/audience-notice',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({shown:true}),signal});
 if(!result.ok||(await result.json()).acknowledged!==true)throw Error('Audience notice unconfirmed');
}

export function showPublicAudienceNotice():Promise<void>{
 return new Promise((resolve,reject)=>{
  const timer=setTimeout(()=>reject(Error('Audience notice was not visible')),8000);
  const shown=()=>{clearTimeout(timer);resolve();},failed=()=>{clearTimeout(timer);reject(Error('Audience notice was not visible'));};
  window.dispatchEvent(new CustomEvent('public-audience-notice',{detail:{shown,failed}}));
 });
}
