/** Home says once that a new password was saved. The page that saves it leaves this mark in the tab while the save is on its way,
 * and takes it back when the save comes back with an error. */
const KEY='mfa-password-saved',FRESH_MS=60_000;
export function markPasswordSaved(){try{sessionStorage.setItem(KEY,String(Date.now()));}catch{/* Then Home just says nothing. */}}
export function forgetPasswordSaved(){try{sessionStorage.removeItem(KEY);}catch{/* Nothing was marked. */}}
export function takePasswordSaved():boolean{try{const at=Number(sessionStorage.getItem(KEY)??0);sessionStorage.removeItem(KEY);return Date.now()-at<FRESH_MS;}catch{return false;}}
