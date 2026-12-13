/** The checked authorization request waits in a short cookie while the person
 * signs in and decides; every use checks it again from scratch, so the cookie
 * carries nothing that is trusted. */
export const PENDING_COOKIE='mfa_oauth_request';
export const PENDING_SECONDS=600;
export const APPROVE_PATH='/oauth/approve';
export const pendingCookie=(query:string)=>`${PENDING_COOKIE}=${encodeURIComponent(query)}; Path=/oauth; Max-Age=${PENDING_SECONDS}; HttpOnly; Secure; SameSite=Lax`;
export const clearedPendingCookie=()=>`${PENDING_COOKIE}=; Path=/oauth; Max-Age=0; HttpOnly; Secure; SameSite=Lax`;
export function readPending(cookieHeader:string|null):URLSearchParams|null{
  for(const part of (cookieHeader??'').split(/;\s*/)){
    const at=part.indexOf('=');
    if(at<0||part.slice(0,at)!==PENDING_COOKIE)continue;
    try{const query=decodeURIComponent(part.slice(at+1));return query.length<=4096?new URLSearchParams(query):null;}catch{return null;}
  }
  return null;
}
