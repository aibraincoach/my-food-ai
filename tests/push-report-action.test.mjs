import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const sw=readFileSync(new URL('../public/sw.js',import.meta.url),'utf8');
test('meal-ready push keeps the #1465 text and adds a Report a wrong number action that opens ?report=1',()=>{
 assert.match(sw,/actions:\s*\[\s*\{ action: "open", title: ja \? "開く" : "Open" \},\s*\{ action: "report", title: ja \? "数値の間違いを報告" : "Report a wrong number" \},?\s*\]/);
 assert.match(sw,/event\.action === "report" \? "\?report=1" : ""/);
 assert.doesNotMatch(sw,/action: "report",[^}]*kcal/);
});
