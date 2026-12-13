import{CORRECTION_VOLUME_ML}from'./correction-volume';
export const DRINK_CORRECTION_NOT_EXACT = 'drink_correction_not_exact';
export type MealDrinkCorrection = { index:number; previousName:string; name:string; ml:number; caffeineMg:number };
const template = /^For meal item (\d+) \(("(?:[^"\\]|\\.)*")\), set the drink name to ("(?:[^"\\]|\\.)*"), volume to (\d+(?:\.\d+)?) ml and caffeine to (\d+(?:\.\d+)?) mg\.$/;
export function drinkCorrectionSentence(value:MealDrinkCorrection):string {
  if (!Number.isInteger(value.index) || value.index<0 || value.index>=100 || !value.previousName || !value.name.trim() || value.name.length>160 || !Number.isFinite(value.ml) || value.ml<CORRECTION_VOLUME_ML.min || value.ml>CORRECTION_VOLUME_ML.max || !Number.isFinite(value.caffeineMg) || value.caffeineMg<0 || value.caffeineMg>1000) throw Error('Invalid drink correction.');
  return `For meal item ${value.index+1} (${JSON.stringify(value.previousName)}), set the drink name to ${JSON.stringify(value.name.trim())}, volume to ${value.ml} ml and caffeine to ${value.caffeineMg} mg.`;
}
export function readDrinkCorrection(text:string):MealDrinkCorrection|null {
  const m=template.exec(text);if(!m)return null;
  try {
    const value={index:Number(m[1])-1,previousName:JSON.parse(m[2]),name:JSON.parse(m[3]),ml:Number(m[4]),caffeineMg:Number(m[5])};
    return drinkCorrectionSentence(value)===text?value:null;
  } catch { return null; }
}
export function exactDrinkCorrections(expected:MealDrinkCorrection[], source:{name:string}[], response:unknown, items:{name:string;portion_text:string|null;region_index:number|null}[]):void {
  if(!expected.length)return;
  if(!Array.isArray(response)||response.length!==expected.length)throw Error(DRINK_CORRECTION_NOT_EXACT);
  for(const e of expected){
    if(source[e.index]?.name!==e.previousName)throw Error(DRINK_CORRECTION_NOT_EXACT);
    const matches=response.filter(r=>r&&r.index===e.index);
    const rows=items.filter(r=>r.region_index===e.index);
    if(matches.length!==1||rows.length!==1||matches[0].name!==e.name||matches[0].ml!==e.ml||matches[0].caffeineMg!==e.caffeineMg||rows[0].name!==e.name||rows[0].portion_text!==`${e.ml} ml`)throw Error(DRINK_CORRECTION_NOT_EXACT);
  }
}
