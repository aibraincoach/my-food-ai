// Only the verified JWT's PKCE recovery method grants access to the reset form.
// A generic email OTP is not proof that this was a password recovery link.
export function recoverySession(claims:unknown,now=Date.now()):boolean{
 if(!claims||typeof claims!=='object'||!('amr' in claims)||!Array.isArray(claims.amr))return false;
 const seconds=Math.floor(now/1000);
 return claims.amr.some(entry=>entry&&typeof entry==='object'&&entry.method==='recovery'&&typeof entry.timestamp==='number'&&Number.isInteger(entry.timestamp)&&entry.timestamp<=seconds&&seconds-entry.timestamp<=15*60);
}
