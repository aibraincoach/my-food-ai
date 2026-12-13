/** Calendar-day distance in the viewer's explicit zone, including DST changes. */
export function relativeMealDays(value:string,now:number,zone:string,locale:string):number|null{
 if(!zone||!Number.isFinite(Date.parse(value))||!Number.isFinite(now))return null;
 try{const format=new Intl.DateTimeFormat(locale,{calendar:'gregory',numberingSystem:'latn',timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit'});
  const day=(date:Date)=>{const parts=format.formatToParts(date),n=(type:string)=>Number(parts.find(part=>part.type===type)?.value);return Date.UTC(n('year'),n('month')-1,n('day'))/86400000;};
  return Math.max(0,day(new Date(now))-day(new Date(value)));
 }catch{return null;}
}
