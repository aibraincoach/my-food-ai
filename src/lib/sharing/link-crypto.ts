import 'server-only';
const enc=new TextEncoder();
const encode=(bytes:Uint8Array)=>btoa(String.fromCharCode(...bytes)).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'');
function decode(value:string){if(!/^[A-Za-z0-9_-]+$/.test(value))throw new Error('Shared link key is invalid.');const text=atob(value.replaceAll('-','+').replaceAll('_','/')+'='.repeat((4-value.length%4)%4));return Uint8Array.from(text,char=>char.charCodeAt(0));}
function keyRing():{active:string;keys:Record<string,string>}{
 let value;try{value=JSON.parse(process.env.MEAL_SHARE_KEYS??'');}catch{throw new Error('Shared link encryption is not configured.');}
 if(!value||typeof value!=='object'||!/^v[1-9][0-9]{0,3}$/.test(value.active)||!value.keys||typeof value.keys!=='object'||Array.isArray(value.keys)||Object.keys(value.keys).length>8||typeof value.keys[value.active]!=='string')throw new Error('Shared link encryption is not configured.');
 return value;
}
async function aes(version:string,usage:'encrypt'|'decrypt'){
 const ring=keyRing(),value=ring.keys[version];if(typeof value!=='string')throw new Error('Shared link encryption key version is unavailable.');const raw=decode(value);if(raw.length!==32)throw new Error('Shared link encryption key is invalid.');
 return crypto.subtle.importKey('raw',raw,'AES-GCM',false,[usage]);
}
export async function encryptShareSecret(postId:string,secret:string){
 const {active}=keyRing(),iv=crypto.getRandomValues(new Uint8Array(12)),key=await aes(active,'encrypt');
 const encrypted=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:enc.encode(postId),tagLength:128},key,enc.encode(secret));
 return {ciphertext:encode(iv)+'.'+encode(new Uint8Array(encrypted)),keyVersion:active};
}
export async function decryptShareSecret(postId:string,ciphertext:string,version:string){
 try{if(!/^[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]{51}$/.test(ciphertext))throw new Error();const [iv,data]=ciphertext.split('.'),key=await aes(version,'decrypt');
 const bytes=await crypto.subtle.decrypt({name:'AES-GCM',iv:decode(iv),additionalData:enc.encode(postId),tagLength:128},key,decode(data));const secret=new TextDecoder('utf-8',{fatal:true}).decode(bytes);if(!/^[A-Za-z0-9]{22}$/.test(secret))throw new Error();return secret;
 }catch{throw new Error('Shared link could not be decrypted.');}
}
/** A dedicated counter key derived from the dedicated application key, never
 * the database service credential. Key rotations intentionally reset the minute. */
export async function linkAddressHash(address:string){
 const ring=keyRing(),raw=decode(ring.keys[ring.active]);if(raw.length!==32)throw new Error('Shared link encryption key is invalid.');
 const seed=await crypto.subtle.importKey('raw',raw,'HKDF',false,['deriveKey']);const key=await crypto.subtle.deriveKey({name:'HKDF',hash:'SHA-256',salt:enc.encode('my-food-ai'),info:enc.encode('meal-link-failure-address-v1')},seed,{name:'HMAC',hash:'SHA-256',length:256},false,['sign']);
 return Array.from(new Uint8Array(await crypto.subtle.sign('HMAC',key,enc.encode(address))),byte=>byte.toString(16).padStart(2,'0')).join('');
}
