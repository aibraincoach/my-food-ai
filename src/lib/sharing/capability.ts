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
export async function linkLookupKeys(request:Request,secret:string){
 const url=new URL(request.url);
 // Vercel supplies/overwrites this edge header. Never trust a caller's generic
 // Forwarded/XFF header on an arbitrary deployment. Local proof is loopback.
 const ip=process.env.VERCEL==='1'?request.headers.get('x-vercel-forwarded-for')?.split(',')[0]?.trim():['localhost','127.0.0.1','[::1]'].includes(url.hostname)?'127.0.0.1':null;
 if(!ip||ip.length>45||!/[.:]/.test(ip)||!/^[0-9a-f:.]+$/i.test(ip))throw new Error('Link lookup unavailable');
 return {p_address_sha256:await linkAddressHash(ip)};
}
