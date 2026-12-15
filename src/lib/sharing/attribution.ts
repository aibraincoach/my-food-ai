import {publicAppUrl} from '@/lib/brand';
/** Attribution carries no content grant and contains no account-derived bytes. */
export const SHARE_ATTRIBUTION_COOKIE='__Host-mfa-share';
export const SHARE_ATTRIBUTION_SECONDS=30*24*60*60;
/** Longest clean target (path and query) the signed-in capture hop carries in ?to=. */
export const ATTRIBUTION_TARGET_MAX=2048;
export const SHARE_ATTRIBUTION_HEADERS={'Cache-Control':'private, no-store','Referrer-Policy':'no-referrer','X-Robots-Tag':'noindex, nofollow'};
export const validAttributionToken=(value:unknown):value is string=>typeof value==='string'&&/^[A-Za-z0-9_-]{22}$/.test(value);
export const validAttributionHash=(value:unknown):value is string=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value);
export function newAttributionToken(random:Pick<Crypto,'getRandomValues'>=crypto):string{
 const bytes=random.getRandomValues(new Uint8Array(16));
 return btoa(String.fromCharCode(...bytes)).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'');
}
export async function attributionHash(value:string):Promise<string>{return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value))),byte=>byte.toString(16).padStart(2,'0')).join('');}
export function attributionTargetPath(value:string):string|null{
 const path=value.endsWith('/')?value.slice(0,-1):value;
 if(/^\/(?:m\/[2-9A-HJ-NP-Za-km-z]{8}|s\/[A-Za-z0-9]{22})$/.test(path))return path;
 if(/^\/social\/[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(path))return path.toLowerCase();
 const match=path.match(/^\/people\/([^/]+)$/);if(!match)return null;
 try{const handle=decodeURIComponent(match[1]);return handle.length>=1&&handle.length<=80&&handle.trim()===handle&&handle!=='.'&&handle!=='..'&&!/[\u0000-\u001f\u007f/\\?#]/.test(handle)?'/people/'+handle.toLowerCase():null;}catch{return null;}
}
export function attributedUrl(base:string,token:string):string{
 const url=new URL(base);if(url.origin!==new URL(publicAppUrl('/')).origin||!validAttributionToken(token)||!attributionTargetPath(url.pathname)||url.username||url.password||url.search||url.hash)throw Error('Invalid attribution address');
 url.searchParams.set('s',token);return url.href;
}
export function validAttributionSearch(url:URL):boolean{return !url.search||(url.searchParams.size===1&&url.searchParams.getAll('s').length===1&&validAttributionToken(url.searchParams.get('s')));}
export const attributionCookieOptions={httpOnly:true,secure:true,sameSite:'lax',path:'/',maxAge:SHARE_ATTRIBUTION_SECONDS} as const;
/** Set by the Edge step only when a signed-in, user-activated click on a tagged
 * link is sent to the capture route; it holds the pending value and lives a
 * minute. The route captures only when it matches, and always clears it, so a
 * page that links straight to the route can't turn a click into a follow. */
export const SHARE_ATTRIBUTION_HOP_COOKIE='__Host-mfa-share-hop';
export const attributionHopCookieOptions={httpOnly:true,secure:true,sameSite:'lax',path:'/',maxAge:60} as const;

export function parseAttributionCookie(value:unknown):{hash:string;privateHash:string|null}|null{
 if(typeof value!=='string'||value.length>129)return null;const parts=value.split('.');
 return (parts.length===1||parts.length===2)&&parts.every(validAttributionHash)?{hash:parts[0],privateHash:parts[1]??null}:null;
}
