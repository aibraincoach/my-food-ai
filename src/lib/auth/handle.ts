// Handle lengths match HTML maxLength and the existing signup contract (UTF-16).
export const HANDLE_MAX_LENGTH=80;
export function normalizeHandle(value:unknown):string|null{
 if(typeof value!=='string')return null;
 const handle=value.trim();
 return handle.length>=1&&handle.length<=HANDLE_MAX_LENGTH&&!handle.includes('\0')?handle:null;
}
