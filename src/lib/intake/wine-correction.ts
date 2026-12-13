import{CORRECTION_VOLUME_ML}from'./correction-volume';
import{DRINK_CORRECTION_NOT_EXACT}from'./meal-drink-correction';
export type WineCorrection={index:number;previousName:string;ml:number};
const pattern=/^For meal item (\d+) \(("(?:[^"\\]|\\.)*")\), set wine volume to (\d+(?:\.\d+)?) ml; keep the printed label and alcohol strength unchanged\.$/;
export function wineCorrectionSentence(v:WineCorrection):string{
 if(!Number.isInteger(v.index)||v.index<0||v.index>=100||!v.previousName||v.previousName.length>160||!Number.isFinite(v.ml)||v.ml<CORRECTION_VOLUME_ML.min||v.ml>CORRECTION_VOLUME_ML.max)throw Error('Invalid wine correction.');
 return `For meal item ${v.index+1} (${JSON.stringify(v.previousName)}), set wine volume to ${v.ml} ml; keep the printed label and alcohol strength unchanged.`;
}
export function readWineCorrection(text:string):WineCorrection|null{
 const m=pattern.exec(text);if(!m)return null;
 try{const v={index:Number(m[1])-1,previousName:JSON.parse(m[2]),ml:Number(m[3])};return wineCorrectionSentence(v)===text?v:null;}catch{return null;}
}
export function exactWineCorrections(expected:WineCorrection[],source:{name:string}[],items:{name:string;portion_text:string|null;region_index:number|null;keep:string|null}[]):void{
 for(const e of expected){const rows=items.filter(r=>r.region_index===e.index);if(source[e.index]?.name!==e.previousName||rows.length!==1||rows[0].name!==e.previousName||rows[0].portion_text!==`${e.ml} ml`||rows[0].keep!==null)throw Error(DRINK_CORRECTION_NOT_EXACT);}
}
