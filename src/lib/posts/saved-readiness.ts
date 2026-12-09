// One current Saved open-handler registration, shared by the real entry buttons.
// Tokens distinguish replacement registrations; no early open intent is retained.
let owner:symbol|null=null;
let ready:symbol|null=null;
const subscribers=new Set<()=>void>();
const changed=()=>{for(const subscriber of [...subscribers])subscriber();};
export const subscribeSavedManager=(subscriber:()=>void)=>{subscribers.add(subscriber);return()=>{subscribers.delete(subscriber);};};
export const savedManagerSnapshot=()=>ready;
export const savedManagerServerSnapshot=()=>null;
export const isSavedManagerCurrent=(token:symbol|null)=>token!==null&&owner===token&&ready===token;

export function registerSavedManager(){
 const token=Symbol('saved-manager');
 owner=token;ready=null;changed();
 return {
  isCurrent:()=>isSavedManagerCurrent(token),
  publish:()=>{if(owner===token){ready=token;changed();}},
  release:()=>{if(owner===token){owner=null;ready=null;changed();}},
 };
}
