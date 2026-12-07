export type ActionRowBounds={width:number;leftEnd:number;rightStart:number};
/** Bounds are measured hit rectangles, so localized text, negative margins and
 * the bookmark/share gap reserve their actual space on the correct side. */
export function actionRowDots(bounds:ActionRowBounds|null,slides:number):{center:number;width:number}|null{
 if(!bounds||!Number.isInteger(slides)||slides<2)return null;
 const {width,leftEnd,rightStart}=bounds;
 if(![width,leftEnd,rightStart].every(Number.isFinite)||width<=0)return null;
 const start=Math.max(0,leftEnd)+8,end=Math.min(width,rightStart)-8;
 const span=slides*6+(slides-1)*5;
 // Do not crop the active page marker or put any marker in a control's hit area.
 if(span>end-start)return null;
 return{width:span,center:Math.max(start+span/2,Math.min(width/2,end-span/2))};
}
