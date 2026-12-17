import {abortSignals} from '@/lib/cancellation';
import {authRedirectOrigin} from '@/lib/auth/redirect-origin';
import {isUuid} from '@/lib/posts/items';
import {createClient} from '@/lib/supabase/server';
import {normalizeHandle} from '@/lib/auth/handle';
import {issueAttributionToken,issueProfileAttribution,type AttributionTarget} from '@/lib/sharing/attribution-server';
import {SHARE_ATTRIBUTION_HEADERS} from '@/lib/sharing/attribution';
const fail=(status:number)=>new Response(null,{status,headers:SHARE_ATTRIBUTION_HEADERS});
export async function POST(request:Request){
 if(!authRedirectOrigin(request.headers.get('origin'))||request.headers.get('sec-fetch-site')==='cross-site')return fail(404);
 const budget=abortSignals.scope([],5000);
 try{
  const db=await createClient(budget.signal),{data:{user},error}=await db.auth.getUser();if(error||!user||user.is_anonymous)return fail(401);
  const reader=request.body?.getReader();if(!reader)return fail(400);const cancel=()=>{void reader.cancel().catch(()=>{});};budget.signal.addEventListener('abort',cancel,{once:true});let bytes=0;const chunks:Uint8Array[]=[];
  try{budget.signal.throwIfAborted();while(true){const part=await reader.read();budget.signal.throwIfAborted();if(part.done)break;bytes+=part.value.byteLength;if(bytes>512){void reader.cancel().catch(()=>{});return fail(400);}chunks.push(part.value);}}finally{budget.signal.removeEventListener('abort',cancel);reader.releaseLock();}
  const raw=new Uint8Array(bytes);let position=0;for(const chunk of chunks){raw.set(chunk,position);position+=chunk.byteLength;}
  let input:unknown;try{input=JSON.parse(new TextDecoder().decode(raw));}catch{return fail(400);}
  if(!input||typeof input!=='object'||Array.isArray(input))return fail(400);
  const keys=Object.keys(input).sort().join(',');
  if(keys==='handle,kind,private'){
   const target=input as {kind:unknown;handle:unknown;private:unknown};
   const handle=normalizeHandle(target.handle);
   if(target.kind!=='profile'||target.private!==false||!handle||handle!==target.handle)return fail(400);
   return issuedResponse(await issueProfileAttribution(user.id,handle,budget.signal));
  }
  if(keys!=='id,kind,private')return fail(400);
  const target=input as AttributionTarget;
  if(!isUuid(target.id)||!['meal','profile'].includes(target.kind)||typeof target.private!=='boolean'||target.kind==='profile'&&target.private)return fail(400);
  return issuedResponse(await issueAttributionToken(user.id,target,budget.signal));
 }catch{return fail(503);}finally{budget.dispose();}
}

function issuedResponse(issued:Awaited<ReturnType<typeof issueAttributionToken>>){
 return issued.status==='issued'?Response.json({token:issued.token},{headers:SHARE_ATTRIBUTION_HEADERS}):fail(issued.status==='limited'?429:404);
}
