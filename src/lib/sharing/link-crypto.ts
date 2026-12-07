import {reportedShareFailure} from './diagnostics';
import 'server-only';
const enc=new TextEncoder();
const encode=(bytes:Uint8Array)=>btoa(String.fromCharCode(...bytes)).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'');
function decode(value:string){if(!/^[A-Za-z0-9_-]+$/.test(value))throw new Error('Shared link key is invalid.');const text=atob(value.replaceAll('-','+').replaceAll('_','/')+'='.repeat((4-value.length%4)%4));return Uint8Array.from(text,char=>char.charCodeAt(0));}
/** Explicit source is for the offline, transactional team rotation script only. */
export function createShareCrypto(source:string){
 let keys:Promise<{aes:CryptoKey;address:CryptoKey}>|undefined;
 const derived=()=>keys??=(async()=>{
  if(typeof source!=='string'||source.length<32)throw new Error('Shared link encryption is not configured.');
  const seed=await crypto.subtle.importKey('raw',enc.encode(source),'HKDF',false,['deriveBits']);
  const raw=await crypto.subtle.deriveBits({name:'HKDF',hash:'SHA-256',salt:enc.encode('my-food-ai'),info:enc.encode('my-food-ai/share-link-key/v1')},seed,256);
  const aes=await crypto.subtle.importKey('raw',raw,'AES-GCM',false,['encrypt','decrypt']);
  const counterSeed=await crypto.subtle.importKey('raw',raw,'HKDF',false,['deriveKey']);
  const address=await crypto.subtle.deriveKey({name:'HKDF',hash:'SHA-256',salt:enc.encode('my-food-ai'),info:enc.encode('meal-link-failure-address-v1')},counterSeed,{name:'HMAC',hash:'SHA-256',length:256},false,['sign']);
  return{aes,address};
 })();
 return{
  async encryptShareSecret(postId:string,secret:string){
   const iv=crypto.getRandomValues(new Uint8Array(12)),{aes}=await derived();
   const encrypted=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:enc.encode(postId),tagLength:128},aes,enc.encode(secret));
   return{ciphertext:encode(iv)+'.'+encode(new Uint8Array(encrypted)),keyVersion:'v1'};
  },
  async decryptShareSecret(postId:string,ciphertext:string,version:string){
   try{if(version!=='v1'||!/^[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]{51}$/.test(ciphertext))throw new Error();
    const[iv,data]=ciphertext.split('.'),{aes}=await derived();
    const bytes=await crypto.subtle.decrypt({name:'AES-GCM',iv:decode(iv),additionalData:enc.encode(postId),tagLength:128},aes,decode(data));const secret=new TextDecoder('utf-8',{fatal:true}).decode(bytes);if(!/^[A-Za-z0-9]{22}$/.test(secret))throw new Error();return secret;
   }catch{throw new Error('Shared link could not be decrypted.');}
  },
  async linkAddressHash(address:string){
   let prepared=false;
   try{const key=(await derived()).address;prepared=true;return Array.from(new Uint8Array(await crypto.subtle.sign('HMAC',key,enc.encode(address))),byte=>byte.toString(16).padStart(2,'0')).join('');}
   catch{throw reportedShareFailure('key',typeof source!=='string'||source.length<32?'not_configured':prepared?'AddressHashError':'KeyDerivationError');}
  }
 };
}
let current:ReturnType<typeof createShareCrypto>|undefined;
const active=()=>current??=createShareCrypto(process.env.SUPABASE_SECRET_KEY??'');
export const encryptShareSecret=(postId:string,secret:string)=>active().encryptShareSecret(postId,secret);
export const decryptShareSecret=(postId:string,ciphertext:string,version:string)=>active().decryptShareSecret(postId,ciphertext,version);
export const linkAddressHash=(address:string)=>active().linkAddressHash(address);
