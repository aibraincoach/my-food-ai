import test from 'node:test';
import assert from 'node:assert/strict';
import {groupCardMetaFromMembers, formatGroupCardMetaLine, formatDayTotalLine} from '../src/lib/meal-groups/group-display.ts';

test('group card meta aggregates time range, photo count and kcal',()=>{
 const meta=groupCardMetaFromMembers(
  [{eaten_at:'2026-11-22T12:10:00Z'},{eaten_at:'2026-11-22T13:08:00Z'}],
  24,
  [{id:'1',name:'Rice',calories:2715,protein_g:0,carbs_g:0,fat_g:0,micronutrients:[]}],
 );
 assert.ok(meta);
 assert.equal(meta.photoCount,24);
 assert.equal(meta.kcal,2715);
 assert.equal(meta.eatenAtMin,'2026-11-22T12:10:00Z');
 const line=formatGroupCardMetaLine(meta,'en','UTC',(k,v)=>`${v.timeRange} · ${v.count} photos · ${v.kcal}`,(_v,z)=>z==='UTC'?'12:10':'x');
 assert.match(line,/12:10/);
});

test('day total stays line uses formatted kcal',()=>{
 const line=formatDayTotalLine('en',{calories:2960,protein_g:0,carbs_g:0,fat_g:0,micronutrients:[]},v=>String(v), (k,v)=>k==='dayTotalStays'?`The day's total stays, ${v.total} either way.`:'');
 assert.equal(line,"The day's total stays, 2,960 kcal either way.");
});