import {clockIn} from '@/lib/time/zone-rules';
/** Calendar-day distance in the viewer's explicit zone, including DST changes. */
export function relativeMealDays(value:string,now:number,zone:string,locale:string):number|null{
 if(!zone||!Number.isFinite(Date.parse(value))||!Number.isFinite(now))return null;
 try{const day=(instant:number)=>{const clock=clockIn(instant,zone);
   const parts=new Intl.DateTimeFormat(locale,{calendar:'gregory',numberingSystem:'latn',timeZone:clock.timeZone,year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(clock.value);
   const n=(type:string)=>Number(parts.find(part=>part.type===type)?.value);return Date.UTC(n('year'),n('month')-1,n('day'))/86400000;};
  return Math.max(0,day(now)-day(Date.parse(value)));
 }catch{return null;}
}
