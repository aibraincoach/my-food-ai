// SQL SOURCE contract for #1597 feedback/report split.
import test from'node:test';import assert from'node:assert/strict';import fs from'node:fs';
const sql=fs.readFileSync(new URL('../supabase/migrations/0200_wait_expectations.sql',import.meta.url),'utf8');
function body(name){const match=sql.match(new RegExp('create(?: or replace)? function public\\.'+name+'\\([\\s\\S]*?as \\$\\$([\\s\\S]*?)end \\$\\$;','i'));assert.ok(match,name);return match[1].replace(/--[^\n]*/g,'').replace(/\s+/g,' ').trim()}
test('save_revision_feedback stores only the vote and never files a report',()=>{
 const b=body('save_revision_feedback');
 assert.doesNotMatch(b,/record_meal_report/);
 assert.match(b,/insert into public\.post_feedback/);
 assert.match(b,/values\(p_post_id,auth\.uid\(\),p_verdict,p_model_comment_id,p_fingerprint\)/);
});
test('record_meal_report accepts down feedback reasons and fills duration',()=>{
 const record=body('record_meal_report');
 assert.match(record,/p_reasons text\[\]/);
 assert.match(record,/analysis_duration_ms/);
 assert.match(record,/meal_kind/);
 assert.match(record,/reasons/);
});