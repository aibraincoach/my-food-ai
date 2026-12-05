import {delayAction} from '@/lib/posts/delayed-action';
export type FollowRequestState='pending'|'approved'|'declined';
/** Keep each pending decline independent of other requests and approval refreshes. */
export function createFollowRequestActions({send,onState,onError,onCommit,onUndoExpired}:{send:(action:'approve'|'decline',handle:string,keepalive:boolean)=>Promise<boolean>;onState:(handle:string,state:FollowRequestState)=>void;onError:()=>void;onCommit?:()=>void;onUndoExpired?:(handle:string)=>void}){
 const pending=new Map<string,ReturnType<typeof delayAction>>(),acting=new Set<string>(),states=new Map<string,FollowRequestState>();
 const state=(handle:string,value:FollowRequestState)=>{states.set(handle,value);onState(handle,value);};
 const available=(handle:string)=>(states.get(handle)??'pending')==='pending'&&!acting.has(handle);
 return{
  async approve(handle:string){
   if(!available(handle))return false;acting.add(handle);
   try{if(!await send('approve',handle,false)){onError();return false;}state(handle,'approved');onCommit?.();return true;}catch{onError();return false;}finally{acting.delete(handle);}
  },
  decline(handle:string){
   if(!available(handle))return false;state(handle,'declined');
   const action=delayAction(5000,async keepalive=>{
    pending.delete(handle);onUndoExpired?.(handle);
    try{if(!await send('decline',handle,Boolean(keepalive))){state(handle,'pending');onError();return;}onCommit?.();}
    catch{state(handle,'pending');onError();}
   },{flushOnHidden:true});pending.set(handle,action);return true;
  },
  undo(handle:string){const action=pending.get(handle);if(!action)return false;action.undo();pending.delete(handle);state(handle,'pending');return true;},
 };
}
