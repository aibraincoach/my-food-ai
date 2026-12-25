/** Requests declined on this page, by the person who declined them. The bell stops counting them at once, though the server hears of it five seconds later. */
let keys:readonly string[]=[];const listeners=new Set<()=>void>();
const change=(next:readonly string[])=>{keys=next;listeners.forEach(listener=>listener());};
const key=(viewer:string,handle:string)=>viewer+' '+handle;
export const declinedNow={
 has:(all:readonly string[],viewer:string,handle:string)=>all.includes(key(viewer,handle)),
 add:(viewer:string,handle:string)=>{if(!keys.includes(key(viewer,handle)))change([...keys,key(viewer,handle)]);},
 remove:(viewer:string,handle:string)=>{if(keys.includes(key(viewer,handle)))change(keys.filter(one=>one!==key(viewer,handle)));},
 /** The server's own list no longer holds these, so the same person asking again counts again. */
 settle:(viewer:string,waiting:readonly string[])=>{const left=keys.filter(one=>!one.startsWith(viewer+' ')||waiting.includes(one.slice(viewer.length+1)));if(left.length<keys.length)change(left);},
 subscribe:(listener:()=>void)=>{listeners.add(listener);return()=>{listeners.delete(listener);};},
 read:()=>keys,
};
