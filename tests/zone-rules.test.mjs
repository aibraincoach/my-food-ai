// #1997: six places stopped changing their clocks in 2026. The app prints and saves times by its own table there, so a
// browser with older rules still shows the right hour.
import test from 'node:test';import assert from 'node:assert/strict';import {createHash} from 'node:crypto';import {readFileSync} from 'node:fs';
import {LAST_CHANGE,clockIn,nextDeviceMidnight,offsetMinutes,ownOffset,wallClock,wallInstant} from '../src/lib/time/zone-rules.ts';
import {formatLocalTime,formatLocalDate} from '../src/lib/time/local.ts';import {fromLocalInput,toLocalInput} from '../src/lib/posts/eaten-at.ts';
import {dateInZone} from '../src/lib/posts/days.ts';import {localDateStart,parseSearchDates} from '../src/lib/search/dates.ts';import {relativeMealDays} from '../src/lib/social/follow-relative.ts';
const now=Date.parse('2026-12-25T12:00:00Z'),HOUR=3600000,WEEK=7*24*HOUR,START=Date.UTC(2026,0,1),END=Date.UTC(2036,0,1);
const known=JSON.parse(readFileSync(new URL('./fixtures/zone-rules-2026e.json',import.meta.url),'utf8'));
const fingerprint=zone=>{let line='';for(let at=START;at<END;at+=WEEK)line+=ownOffset(at,zone)+',';return createHash('sha256').update(line).digest('hex').slice(0,8);};
test('no place has changed its clock rules since the table was made',()=>{
 // Every zone's offsets for 2026 to 2035, as fingerprints from time zone release 2026e. If this fails, the zones named
 // below have new rules: read data.iana.org/time-zones/tzdb/NEWS, add or change their lines in src/lib/time/zone-rules.ts,
 // then rewrite the fixture. An older Node differs only in the places the table already covers.
 const changed=Object.keys(known.zones).filter(zone=>fingerprint(zone)!==known.zones[zone]);
 assert.deepEqual(process.versions.tz<known.release?changed.filter(zone=>!LAST_CHANGE[zone]):changed,[]);
});
test('the table gives the 2026e hour in each of its places from its first line on',()=>{
 for(const [zone,[from,minutes]] of Object.entries(LAST_CHANGE)){
  assert.equal(offsetMinutes(from,zone),minutes,zone);assert.equal(offsetMinutes(now,zone),minutes,zone);
  if(process.versions.tz<known.release)continue;
  assert.notEqual(ownOffset(from-60000,zone),minutes,zone);
  for(let at=from;at<END;at+=29*HOUR)if(ownOffset(at,zone)!==minutes)assert.fail(zone+' '+new Date(at).toISOString());
 }
});
/** Plays a browser with the rules from before 2026: Edmonton, or its old name, still behaves like Denver. */
function oldBrowser(zone,run){
 const Real=Intl.DateTimeFormat;
 Intl.DateTimeFormat=function(locale,options={}){const old=options.timeZone===zone||options.timeZone===undefined,format=new Real(locale,{...options,timeZone:old?'America/Denver':options.timeZone});if(old)format.resolvedOptions=()=>({...Real.prototype.resolvedOptions.call(format),timeZone:zone});return format;};
 try{assert.equal(new Intl.DateTimeFormat('en',{timeZone:zone,hour:'numeric',hourCycle:'h23'}).format(now),'05','the pretended browser is an hour behind');run(zone);}finally{Intl.DateTimeFormat=Real;}
}
// 12:30 in the night of December 25 in Edmonton. The old rules say 11:30 pm on the 24th.
const meal='2026-12-25T06:30:00.000Z';
for(const zone of ['America/Edmonton','America/Yellowknife','Canada/Mountain']){
 test(`${zone}: time, day and weekday are right in an old browser`,()=>oldBrowser(zone,()=>{
  assert.equal(formatLocalTime('en',meal,zone).replace(/\s/g,' '),'12:30 AM');assert.match(formatLocalTime('en',meal,zone,true),/^Friday/);
  assert.match(formatLocalDate('en',meal,zone),/Dec 25/);assert.equal(dateInZone(meal,zone),'2026-12-25');
  assert.equal(localDateStart('2026-12-25',zone),'2026-12-25T06:00:00.000Z');assert.equal(parseSearchDates('yesterday',zone,new Date(meal)).from,'2026-12-24T06:00:00.000Z');
 }));
 test(`${zone}: a typed time is stored as the right instant, and opening then saving changes nothing`,()=>oldBrowser(zone,()=>{
  assert.equal(toLocalInput(new Date(meal)),'2026-12-25T00:30');assert.equal(fromLocalInput('2026-12-25T00:30',now),meal);
  assert.equal(fromLocalInput('2026-12-25T05:55',now),'2026-12-25T11:55:00.000Z','a time a few minutes ago is not in the future');
  assert.equal(new Date(nextDeviceMidnight(now)).toISOString(),'2026-12-26T06:00:00.000Z');
 }));
}
test('days between a meal before the table and today are counted right',()=>oldBrowser('America/Edmonton',zone=>{
 assert.equal(relativeMealDays('2026-02-28T07:30:00Z',Date.parse('2026-12-25T06:30:00Z'),zone,'en'),300);
 assert.equal(relativeMealDays('2026-12-24T06:30:00Z',Date.parse('2026-12-25T06:30:00Z'),zone,'en'),1);
}));
test('every other place, and earlier dates, use the machine\'s own rules',()=>{
 for(const zone of ['America/New_York','Europe/London','Asia/Tokyo','Asia/Kuala_Lumpur','UTC'])assert.deepEqual(clockIn(now,zone),{value:now,timeZone:zone});
 assert.equal(offsetMinutes(Date.parse('2026-01-15T12:00:00Z'),'America/Edmonton'),-420);
});
test('a repeated clock time is the first one, a skipped one moves on, and nonsense is refused',()=>{
 const zone='America/New_York';
 assert.equal(new Date(wallInstant('2026-11-01T01:30',zone)).toISOString(),'2026-11-01T05:30:00.000Z');
 assert.equal(new Date(wallInstant('2026-03-08T02:30',zone)).toISOString(),'2026-03-08T07:30:00.000Z');
 for(const bad of ['','2026-02-30T10:00','2026-12-25','2026-12-25T25:00'])assert.equal(wallInstant(bad,zone),null,bad);
 for(let at=now-400*24*HOUR;at<now;at+=7*HOUR){const back=wallInstant(wallClock(at,zone),zone);assert.ok(back===at||back===at-HOUR);}
});
