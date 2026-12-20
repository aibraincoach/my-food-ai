/** Photo count rules shared by the capture sheet and the composer. */
export type PhotoTooMany={fit:number;chosen:number};
export function photoLimit({chosen,kept,pending,max}:{chosen:number;kept:number;pending:number;max:number}):{fit:number;tooMany:PhotoTooMany|null}{
 const capacity=Math.max(0,max-kept-pending);
 const fit=Math.min(Math.max(0,chosen),capacity);
 const tooMany=chosen>0&&fit<chosen&&capacity>0?{fit,chosen}:null;
 return {fit,tooMany};
}
export function isPhotoLimitFull({kept,pending,max}:{kept:number;pending:number;max:number}):boolean{
 return kept+pending>=max;
}
