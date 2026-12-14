import {isTeaId,type TeaId} from './tea-references';

// PM 2026-12-13 23:00Z: the tea panel opens on the last tea posted on this device.
export const LAST_TEA_KEY='mfa:last-tea';
export function readLastTea():TeaId{
  try{const stored=localStorage.getItem(LAST_TEA_KEY);return isTeaId(stored)?stored:'tea-black';}catch{return 'tea-black';}
}
export function rememberTea(id:TeaId):void{
  try{localStorage.setItem(LAST_TEA_KEY,id);}catch{/* private mode: not remembered */}
}
