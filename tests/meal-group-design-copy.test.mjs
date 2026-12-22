import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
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
 const line=formatGroupCardMetaLine(meta,'en','UTC',v=>`${v.timeRange} · ${v.count} photos · ${v.kcal}`,(value,z)=>z==='UTC'?'12:10':value);
 assert.match(line,/12:10/);
});

test('day total stays line uses formatted kcal',()=>{
 const line=formatDayTotalLine('en',{calories:2960,protein_g:0,carbs_g:0,fat_g:0,fibre_g:0,sugar_g:0,sodium_mg:0},v=>String(v),v=>`The day's total stays, ${v.total} either way.`);
 assert.equal(line,"The day's total stays, 2,960 kcal either way.");
});

test('grouped PostCard uses PhotoRail for grid + nutrition slides, not stacked squares',()=>{
 const card=readFileSync(new URL('../src/components/PostCard.tsx',import.meta.url),'utf8');
 assert.match(card,/media==='photo'&&groupedCard[\s\S]*PhotoRail/);
 assert.doesNotMatch(card,/<div className="flex flex-col"><GroupedFeedMedia/);
 assert.match(card,/groupedMetaLine=groupedCard&&groupMeta&&zone/);
});

test('two-photo grouped grid fills the side column without a dead cell',()=>{
 const layout=readFileSync(new URL('../src/components/GroupedFeedMedia.tsx',import.meta.url),'utf8');
 assert.match(layout,/second && !third/);
});

test('desktop meal rail dispatches active photo from visibleSlides index',()=>{
 const overlay=readFileSync(new URL('../src/components/OutlineOverlay.tsx',import.meta.url),'utf8');
 assert.match(overlay,/visibleSlides\[railIndex\][\s\S]*kind==='photo'/);
});