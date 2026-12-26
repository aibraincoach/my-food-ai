/** Carries the email from Sign in to Reset your password, and between its steps, in this tab only; it is never put in an address.
 * After ten minutes it is somebody else's turn at this browser, perhaps, and it is no longer offered. */
const KEY='mfa-typed-email',KEEP_MS=600_000;
export function keepTypedEmail(email:string){try{sessionStorage.setItem(KEY,Date.now()+' '+email);}catch{/* The field just starts empty. */}}
export function typedEmail():string{try{const [at,email='']=(sessionStorage.getItem(KEY)??'').split(' ');return Date.now()-Number(at)<KEEP_MS?email:'';}catch{return '';}}
export function takeTypedEmail():string{const email=typedEmail();try{sessionStorage.removeItem(KEY);}catch{/* Nothing was kept. */}return email;}
