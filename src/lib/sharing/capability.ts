import {isReportedShareFailure,reportedShareFailure,shareDiagnostic} from './diagnostics';
import {linkAddressHash} from './link-crypto';
import 'server-only';
const ALPHABET='ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
const encoder=new TextEncoder();
const hex=(value:ArrayBuffer)=>Array.from(new Uint8Array(value),byte=>byte.toString(16).padStart(2,'0')).join('');
export const validShareSecret=(value:string)=>/^[A-Za-z0-9]{22}$/.test(value);
/** Rejection sampling: uniform base62, independent of every meal/account id. */
export function newShareSecret(){let value='';while(value.length<22){for(const byte of crypto.getRandomValues(new Uint8Array(32))){if(byte<248)value+=ALPHABET[byte%62];if(value.length===22)break;}}return value;}
export const shareSecretHash=async(secret:string)=>hex(await crypto.subtle.digest('SHA-256',encoder.encode(secret)));
export const LINK_HEADERS={'Cache-Control':'private, no-store','Referrer-Policy':'no-referrer','X-Robots-Tag':'noindex, nofollow','X-Content-Type-Options':'nosniff'};
export function linkFailure(status:404|429|503){return new Response(status===404?'Not found':status===429?'Too many requests. Try again later.':'The meal could not be loaded. Try again.',{status,headers:{...LINK_HEADERS,'Content-Type':'text/plain; charset=utf-8',...(status===429?{'Retry-After':'60'}:{})}});}
const noAddressLogged=new WeakSet<Request>();
export async function linkLookupKeys(request:Request,secret:string){
 const url=new URL(request.url);
 // Only deployment environment markers enable proxy-header trust. An incoming
 // x-vercel-id, Host or forwarded header is never platform evidence.
 const vercel=process.env.VERCEL==='1'||Boolean(process.env.VERCEL_ENV);
 const valid=(value:string|null|undefined):value is string=>Boolean(value&&value.length<=45&&/[.:]/.test(value)&&/^[0-9a-f:.]+$/i.test(value));
 const candidates=vercel?['x-vercel-forwarded-for','x-real-ip','x-forwarded-for'].map(name=>request.headers.get(name)?.split(',')[0]?.trim()):[];
 const local=['localhost','127.0.0.1','[::1]'].includes(url.hostname);
 const address=(vercel?candidates.find(valid):local?'127.0.0.1':undefined)??'unknown';
 // Availability trade: missing/invalid addresses share one failure-limiter
 // bucket. The capability and RPC authorization contract is unchanged.
 if(address==='unknown'&&!noAddressLogged.has(request)){
  noAddressLogged.add(request);shareDiagnostic('lookup_keys','no_ip');
 }
 try{return {p_address_sha256:await linkAddressHash(address)};}
 catch(error){
  // linkAddressHash reports its fixed key-stage class. Do not emit a second line.
  if(isReportedShareFailure(error))throw error;
  throw reportedShareFailure('lookup_keys','LookupKeyError');
 }
}
