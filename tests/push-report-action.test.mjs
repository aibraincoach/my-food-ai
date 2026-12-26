import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const sw=readFileSync(new URL('../public/sw.js',import.meta.url),'utf8');
test('meal-ready push keeps Open always and adds Report only when the payload marks a reportable meal',()=>{
 assert.match(sw,/const actions = \[\{ action: "open", title: ja \? "開く" : "Open" \}\]/);
 assert.match(sw,/if \(payload\.report === true\)/);
 assert.match(sw,/actions\.push\(\{ action: "report", title: ja \? "数値の間違いを報告" : "Report a wrong number" \}\)/);
 assert.match(sw,/event\.action === "report" \? "\?report=1" : ""/);
 assert.doesNotMatch(sw,/action: "report",[^}]*kcal/);
});
