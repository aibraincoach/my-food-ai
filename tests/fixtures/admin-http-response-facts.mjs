// Fixed-field diagnostic only: never serialize a Response, URL, body, cookie or header collection.
export function adminPageResponseFacts(response,base,expectedPath){
 const status=Number.isInteger(response.status)&&response.status>=100&&response.status<=599?response.status:null;
 let redirect='NONE',rscPresent=null;
 const raw=response.headers.get('location');
 if(raw!==null){
  redirect='UNKNOWN';
  if(typeof raw==='string'&&raw.length<=2048){
   try{
    const origin=new URL(base).origin,url=new URL(raw,origin);
    if(url.origin!==origin)redirect='OTHER_ORIGIN';
    else if(!url.username&&!url.password){
     if(url.pathname===expectedPath){redirect='SAME_ORIGIN_SAME_PATH';rscPresent=url.searchParams.has('_rsc');}
     else redirect='SAME_ORIGIN_OTHER_PATH';
    }
   }catch{/* Unknown remains a fixed code. */}
  }
 }
 return {case:'ADMIN_PERSON_RSC_PREFETCH',status,redirect,rscPresent};
}
