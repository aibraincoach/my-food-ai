/** Requests declined on this page. The bell stops counting them at once, though the server hears of it five seconds later. */
let handles:readonly string[]=[];const listeners=new Set<()=>void>();
const change=(next:readonly string[])=>{handles=next;listeners.forEach(listener=>listener());};
export const declinedNow={
 add:(handle:string)=>{if(!handles.includes(handle))change([...handles,handle]);},
 remove:(handle:string)=>{if(handles.includes(handle))change(handles.filter(one=>one!==handle));},
 subscribe:(listener:()=>void)=>{listeners.add(listener);return()=>{listeners.delete(listener);};},
 read:()=>handles,
};
