import type {DrinkRow} from './hydration';
type DayRow=Pick<DrinkRow,'kind'|'ml'|'amount'|'caffeineMg'|'alcoholG'>;
const knownAlcohol=(row:DayRow)=>typeof row.alcoholG==='number'&&Number.isFinite(row.alcoholG);
// #1768: how much a drink adds to the drinks sheet's day line. Every drink, alcohol included, counts its served ml.
// Water logged without ml counts its amount, which is its ml. Any other drink without ml (caffeine's amount is mg,
// alcohol's is grams) has an unknown volume (null), so the day line says so instead of adding a silent 0.
// A value that isn't a finite, non-negative number is unknown too, so one bad row can't turn the total into NaN.
export function drinkDayMl(row:Pick<DayRow,'kind'|'ml'|'amount'>):number|null{
 const volume=row.ml!=null?Number(row.ml):row.kind==='water'&&row.amount!=null?Number(row.amount):null;
 return volume!==null&&Number.isFinite(volume)&&volume>=0?volume:null;
}
export function intakeDaySummary(rows:readonly DayRow[]){
 const alcoholRows=rows.filter(row=>row.kind==='alcohol');
 const volumes=rows.map(drinkDayMl);
 // 'partial' needs a known total above 0; a day whose only known volume is 0 reads as unknown.
 const ml=volumes.reduce<number>((total,value)=>total+(value??0),0),unknown=volumes.includes(null);
 return{
  ml,
  mlState:!unknown?'known' as const:ml>0?'partial' as const:'unknown' as const,
  caffeine:rows.reduce((total,row)=>total+(row.kind==='caffeine'?row.amount??0:row.kind==='alcohol'?row.caffeineMg??0:0),0),
  alcohol:alcoholRows.reduce((total,row)=>total+(knownAlcohol(row)?row.amount??0:0),0),
  alcoholKnown:alcoholRows.some(knownAlcohol),
  alcoholUnavailable:alcoholRows.some(row=>!knownAlcohol(row)),
  caffeineUnknown:rows.some(row=>row.kind==='caffeine'&&row.amount===null),
 };
}
