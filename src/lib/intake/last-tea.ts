import {isTeaId,type TeaId} from './tea-references';

// PM 2026-12-13 23:00Z: the tea panel opens on the last tea posted on this
// device. Kept per account, so the next person on the phone starts on Black
// tea and gets their own memory (planner 01:00Z). No account: not remembered.
const PREFIX='mfa:last-tea:';
export const lastTeaKey=(userId:string)=>PREFIX+userId;
export function readLastTea(userId:string|null):TeaId{
  if(!userId)return 'tea-black';
  try{const stored=localStorage.getItem(lastTeaKey(userId));return isTeaId(stored)?stored:'tea-black';}catch{return 'tea-black';}
}
export function rememberTea(userId:string|null,id:TeaId):void{
  if(!userId)return;
  try{localStorage.setItem(lastTeaKey(userId),id);}catch{/* private mode: not remembered */}
}
