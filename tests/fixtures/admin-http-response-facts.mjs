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
 const type=response.headers.get('content-type');
 const media=typeof type==='string'?type.split(';',1)[0].trim().toLowerCase():null;
 const contentType=media===null?'ABSENT':media==='text/plain'?'TEXT_PLAIN':media==='text/x-component'?'RSC':media==='text/html'?'HTML':'OTHER';
 return {case:'ADMIN_PERSON_RSC_PREFETCH',status,redirect,rscPresent,contentType};
}

// Both counts scope the same exact actor, target, person surface and view action.
export function adminPageAuditDelta(raw,baseline){
 if(typeof raw!=='string'||!/^\d+$/.test(raw)||typeof baseline!=='string'||!/^\d+$/.test(baseline))return 'READ_ERROR';
 const observed=Number(raw);baseline=Number(baseline);if(!Number.isSafeInteger(observed)||!Number.isSafeInteger(baseline))return 'READ_ERROR';
 const delta=observed-baseline;
 return delta===0?'ZERO':delta===1?'ONE':'OTHER';
}

// Boolean only; caller must never print the private input or response payload.
export function hasPrivatePersonFact(rendered,email){
 return typeof rendered==='string'&&typeof email==='string'&&email.length>0&&rendered.includes(email);
}
