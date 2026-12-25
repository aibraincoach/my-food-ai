/** Carries the email from Sign in to Reset your password in this tab only; it is never put in an address. */
const KEY='mfa-typed-email';
export function keepTypedEmail(email:string){try{sessionStorage.setItem(KEY,email);}catch{/* The field just starts empty. */}}
export function takeTypedEmail():string{try{const email=sessionStorage.getItem(KEY)??'';sessionStorage.removeItem(KEY);return email;}catch{return '';}}
