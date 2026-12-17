type Point = {id:number;x:number;y:number};
type SwipeOptions = {snapshot:()=>{index:number;count:number;width:number};offset:(value:number)=>void;step:(value:number)=>void};

// Normalize a retained index before stepping when the last photo was removed.
export function stepPhotoSlide(index:number,count:number,step:number){
 const last=Math.max(0,count-1);
 return Math.max(0,Math.min(last,Math.min(index,last)+step));
}

// Native pan-y and pinch-zoom own their pointer cancellation. Track only a
// single horizontal gesture; a second finger invalidates it until both lift.
export function createPhotoSwipe(options:SwipeOptions){
 const pointers=new Set<number>();
 let start:(Point & {index:number;horizontal:boolean})|null=null;
 let offset=0;
 const reset=()=>{start=null;offset=0;options.offset(0);};
 const move=(point:Point)=>{
  if(!start||point.id!==start.id)return false;
  const current=options.snapshot();
  if(current.index!==start.index){reset();return false;}
  const dx=point.x-start.x,dy=point.y-start.y;
  if(!start.horizontal){
   if(Math.max(Math.abs(dx),Math.abs(dy))<8)return false;
   if(Math.abs(dx)<=Math.abs(dy)*1.2){reset();return false;}
   start.horizontal=true;
  }
  offset=(dx>0&&current.index===0)||(dx<0&&current.index>=current.count-1)?0:Math.max(-current.width,Math.min(current.width,dx));
  options.offset(offset);
  return true;
 };
 return {
  down(point:Point){
   pointers.add(point.id);reset();
   const {index,count}=options.snapshot();
   if(pointers.size===1&&count>1)start={...point,index,horizontal:false};
  },
  move,
  up(point:Point){
   move(point);
   const threshold=Math.max(40,Math.min(80,options.snapshot().width*0.18));
   const step=start?.horizontal&&Math.abs(offset)>=threshold?(offset<0?1:-1):0;
   pointers.delete(point.id);reset();
   if(step)options.step(step);
  },
  cancel(id:number){pointers.delete(id);reset();},
  cancelAll(){pointers.clear();reset();},
 };
}
