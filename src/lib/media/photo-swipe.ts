type Point = {id:number;x:number;y:number};
type SwipeOptions = {snapshot:()=>{index:number;count:number;width:number};offset:(value:number)=>void;step:(value:number)=>void};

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
  down(point:Point,canStart=true){
   pointers.add(point.id);reset();
   const {index,count}=options.snapshot();
   if(canStart&&pointers.size===1&&count>1)start={...point,index,horizontal:false};
  },
  move,
  up(point:Point){
   if(!pointers.has(point.id))return;
   move(point);
   const threshold=Math.max(40,Math.min(80,options.snapshot().width*0.18));
   const step=start?.horizontal&&Math.abs(offset)>=threshold?(offset<0?1:-1):0;
   pointers.delete(point.id);reset();
   if(step)options.step(step);
  },
  cancel(id:number){if(pointers.delete(id))reset();},
  reset(){pointers.clear();reset();},
 };
}

export function mealDetailSlides<T extends {kind?: 'photo' | 'card'; url: string}>(
  slides: T[],
  showResults: boolean,
): (T | {kind: 'card'; url: string; id: undefined; previewUrl?: undefined; width?: undefined; height?: undefined; not_eaten?: undefined})[] {
  const photos = slides.filter(slide => slide.kind === 'photo');
  if (!photos.length || !showResults) return photos;
  const card = slides.find(slide => slide.kind === 'card');
  return [...photos, card ?? {kind: 'card', url: '', id: undefined}];
}
