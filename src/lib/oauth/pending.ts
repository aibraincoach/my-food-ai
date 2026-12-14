/** The checked authorization request waits in a short cookie while the person
 * signs in and decides; every use checks it again from scratch, so the cookie
 * carries nothing that is trusted. */
export const PENDING_COOKIE='mfa_oauth_request';
/** 30 minutes, so a sign-up that waits for its confirmation email still finds
 * the request (planner 02:58Z; was 10). */
export const PENDING_SECONDS=30*60;
export const APPROVE_PATH='/oauth/approve';
/** Longest stored query: the whole Set-Cookie then fits a browser's 4096-byte
 * cookie limit. A longer one would be dropped silently and the person would see
 * "invalid or expired", so it is refused instead. */
export const PENDING_MAX=3900;
/** Next's cookies() URI-decodes a value, so the query is encoded once more
 * here; the size limit applies to that stored form. null: too long. */
export function pendingCookie(query:string):string|null{
  const value=encodeURIComponent(query);
  return value.length>PENDING_MAX?null:`${PENDING_COOKIE}=${value}; Path=/oauth; Max-Age=${PENDING_SECONDS}; HttpOnly; Secure; SameSite=Lax`;
}
export const clearedPendingCookie=()=>`${PENDING_COOKIE}=; Path=/oauth; Max-Age=0; HttpOnly; Secure; SameSite=Lax`;
/** The waiting request from cookies().get(PENDING_COOKIE)?.value (already
 * decoded by Next), or null when absent or too long. */
export function readPendingQuery(value:string|undefined):URLSearchParams|null{
  return value&&value.length<=PENDING_MAX?new URLSearchParams(value):null;
}
