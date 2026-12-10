// SQL SOURCE contract only; PostgreSQL transaction/concurrency is authored UNRUN.
import test from'node:test';import assert from'node:assert/strict';import fs from'node:fs';
const sql=fs.readFileSync(new URL('../supabase/migrations/0116_meal_reports.sql',import.meta.url),'utf8');
function body(name){const match=sql.match(new RegExp('create(?: or replace)? function public\\.'+name+'\\([\\s\\S]*?as \\$\\$([\\s\\S]*?)end \\$\\$;','i'));assert.ok(match,name);return match[1].replace(/--[^\n]*/g,'').replace(/\s+/g,' ').trim()}
test('legacy down reuse is owner/current-revision checked before lookup and still reaches requested vote write',()=>{
 const b=body('save_revision_feedback'),report=b.indexOf('perform public.record_meal_report('),write=b.indexOf('insert into public.post_feedback');
 assert.ok(report>0&&write>report);
 assert.match(b.slice(0,report),/from public\.posts where id=p_post_id and user_id=auth\.uid\(\) and deleted_at is null and status='ready' for update/);
 assert.match(b.slice(0,report),/if not found then raise exception 'Meal unavailable' using errcode='42501'/);
 assert.match(b.slice(0,report),/p_verdict not in \('up','down'\) or p_verdict is null/);
 assert.match(b.slice(0,report),/p_model_comment_id is null or p_fingerprint is null/);
 assert.match(b.slice(0,report),/r:=public\.feedback_revision\(p_post_id\)/);
 assert.match(b.slice(0,report),/r->>'modelCommentId' is distinct from p_model_comment_id::text or r->>'fingerprint' is distinct from p_fingerprint then raise exception 'Meal changed' using errcode='PT409'/);
 assert.doesNotMatch(b.slice(0,write),/\breturn\b/i);
 assert.match(b.slice(report,write),/; end if; $/); // Common requested-vote write is outside report-only branch.
 assert.match(b.slice(write),/values\(p_post_id,auth\.uid\(\),p_verdict,p_model_comment_id,p_fingerprint\)/);
 assert.match(b.slice(write),/set verdict=excluded\.verdict,model_comment_id=excluded\.model_comment_id,item_fingerprint=excluded\.item_fingerprint/);
});
test('restoring legacy down reuses one deterministic report/outbox and skips identical feedback rewrite',()=>{
 const legacy=body('save_revision_feedback'),record=body('record_meal_report');
 assert.match(legacy,/md5\(concat_ws\(':',auth\.uid\(\),p_post_id,p_model_comment_id,p_fingerprint,'legacy-down'\)\)::uuid/);
 assert.deepEqual([...legacy.matchAll(/insert into public\.([a-z_]+)/g)].map(m=>m[1]),['post_feedback']);
 assert.ok(record.indexOf('return previous.id;')<record.indexOf('insert into public.meal_report_outbox'));
 assert.ok(record.indexOf('return previous.id;')<record.indexOf('insert into public.meal_reports'));
 assert.ok(record.indexOf('return previous.id;')<record.indexOf('insert into public.jobs'));
 assert.match(record,/previous\.post_id is distinct from p_post_id[\s\S]*raise exception 'Request reused'/);
 for(const column of['verdict','model_comment_id','item_fingerprint'])assert.ok(legacy.includes('public.post_feedback.'+column+' is distinct from excluded.'+column));
});
