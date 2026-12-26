import type {DrinkRow} from './hydration';
import {rowCaffeineUnknown} from './intake';
type DayRow=Pick<DrinkRow,'kind'|'ml'|'amount'|'caffeineMg'|'caffeineUnknown'|'alcoholG'>;
const knownAlcohol=(row:DayRow)=>typeof row.alcoholG==='number'&&Number.isFinite(row.alcoholG);
export function intakeDaySummary(rows:readonly DayRow[]){
 const alcoholRows=rows.filter(row=>row.kind==='alcohol');
 return{
  ml:rows.reduce((total,row)=>total+(row.kind==='alcohol'?0:row.ml??(row.kind==='water'?row.amount??0:0)),0),
  caffeine:rows.reduce((total,row)=>total+(row.kind==='caffeine'?row.amount??0:row.kind==='alcohol'?row.caffeineMg??0:0),0),
  alcohol:alcoholRows.reduce((total,row)=>total+(knownAlcohol(row)?row.amount??0:0),0),
  alcoholKnown:alcoholRows.some(knownAlcohol),
  alcoholUnavailable:alcoholRows.some(row=>!knownAlcohol(row)),
  caffeineUnknown:rows.some(rowCaffeineUnknown),
 };
}
