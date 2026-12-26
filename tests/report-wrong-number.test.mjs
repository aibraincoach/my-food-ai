import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {buildReportRequest,clampReportNote,initialReportChoice,reportOutcome} from '../src/lib/reports/submit.ts';

test('Round 53B defaults: first food selected, no reason until chosen',()=>{
 assert.deepEqual(initialReportChoice([{id:'33333333-3333-4333-8333-333333333333'}]),{food:'33333333-3333-4333-8333-333333333333',reason:'',note:''});
 assert.deepEqual(initialReportChoice(),{food:'whole',reason:'',note:''});
});
test('meal → link → Send: notification lands on ?report=1 and Send needs a chosen reason',()=>{
 const activity=readFileSync(new URL('../src/components/social/MealActivity.tsx',import.meta.url),'utf8');
 assert.match(activity,/reportablePostIds\?\.has\(row\.post_id\)/);
 assert.match(activity,/href=\{'\/posts\/'\+row\.post_id\+'\?report=1'\}/);
 const sheet=readFileSync(new URL('../src/components/ReportWrongNumber.tsx',import.meta.url),'utf8');
 assert.match(sheet,/disabled=\{phase === 'sending' \|\| !reason\}/);
 const choice=initialReportChoice([{id:'33333333-3333-4333-8333-333333333333'}]);
 choice.reason='other';
 const req=buildReportRequest('11111111-1111-4111-8111-111111111111',{modelCommentId:'22222222-2222-4222-8222-222222222222',fingerprint:'a'.repeat(32)},choice);
 assert.equal(req.targetItemId,'33333333-3333-4333-8333-333333333333');assert.equal(req.reason,'other');
});
test('a chosen food and note are sent; the note counts characters and stops at 280',()=>{
 const note='😀'.repeat(300);assert.equal(Array.from(clampReportNote(note)).length,280);
 const req=buildReportRequest('r',{modelCommentId:'m',fingerprint:'f'},{food:'33333333-3333-4333-8333-333333333333',reason:'high',note:'Too much salt'});
 assert.equal(req.targetItemId,'33333333-3333-4333-8333-333333333333');assert.equal(req.reason,'high');assert.equal(req.note,'Too much salt');
});
test('send outcomes map to sent, stale (meal changed), gone (meal removed) and failed; a retry reuses the same requestId',()=>{
 assert.equal(reportOutcome(201),'sent');assert.equal(reportOutcome(200),'sent');assert.equal(reportOutcome(409),'stale');assert.equal(reportOutcome(404),'gone');assert.equal(reportOutcome(500),'failed');assert.equal(reportOutcome(400),'failed');
 const choice={food:'whole',reason:'other',note:'Keep this note'};
 const first=buildReportRequest('same-request',{modelCommentId:'m',fingerprint:'f'},choice);
 const retry=buildReportRequest('same-request',{modelCommentId:'m',fingerprint:'f'},choice);
 assert.equal(retry.requestId,first.requestId);assert.equal(retry.note,'Keep this note');
});

test('?report=1 is cleared after initialized when the sheet cannot open (non-ready meal, other owner, or read-only)',()=>{
 const overlay=readFileSync(new URL('../src/components/OutlineOverlay.tsx',import.meta.url),'utf8');
 assert.match(overlay,/const showTile=Boolean\(owner\)&&status==='ready'&&!readOnly;/);
 assert.match(overlay,/const canReport=showTile&&items\.length>0;/);
 assert.match(overlay,/wrongNumberReportPending/);
 assert.match(overlay,/if\(!initialized\|\|canReport\|\|reportPending\|\|typeof window==='undefined'\)return;/);
 assert.match(overlay,/url\.searchParams\.delete\('report'\)/);
 assert.match(overlay,/window\.history\.replaceState\(null,'',url\.pathname\+url\.search\+url\.hash\)/);
});

test('the report entry mounts only when the sheet can open now, and opens from ?report=1',()=>{
 const overlay=readFileSync(new URL('../src/components/OutlineOverlay.tsx',import.meta.url),'utf8');
 assert.match(overlay,/\{initialized&&canReport&&<div className="px-inset py-2"><ReportWrongNumber postId=\{postId\}\/><\/div>\}/);
 assert.doesNotMatch(overlay,/reportPending\).*<ReportWrongNumber/);
 const sheet=readFileSync(new URL('../src/components/ReportWrongNumber.tsx',import.meta.url),'utf8');
  assert.match(sheet,/useSearchParams\(\)/);
  assert.match(sheet,/searchParams\?\.get\('report'\) === '1'/);
  assert.match(sheet,/reportDeepLink/);
 assert.match(sheet,/reportOutcome\(response\.status\)/);
});

test('the sheet shows Sending while the request runs, keeps the note on failure, and allows a retry from failed',()=>{
 const sheet=readFileSync(new URL('../src/components/ReportWrongNumber.tsx',import.meta.url),'utf8');
 assert.match(sheet,/setPhase\('sending'\)/);
 assert.match(sheet,/phase === 'sending' \? t\('reportSending'\) : t\('reportSend'\)/);
 assert.match(sheet,/phase !== 'form' && phase !== 'failed'/,'retry is allowed only from form or failed');
 assert.match(sheet,/const editing = phase === 'form' \|\| phase === 'sending' \|\| phase === 'failed' \|\| phase === 'stale'/);
 assert.doesNotMatch(sheet,/setPhase\('failed'\)[^;]*setNote/,'a failed send must keep the note');
 assert.match(sheet,/requestId\.current = crypto\.randomUUID\(\)/);
 assert.match(sheet,/if \(lastAttempt\.current && lastAttempt\.current !== attempt\) requestId\.current = crypto\.randomUUID\(\)/,'an edited retry gets a new requestId');
});

test('a failed initial load shows a retry instead of a dead Send button, and ?report=1 is stripped after opening',()=>{
 const sheet=readFileSync(new URL('../src/components/ReportWrongNumber.tsx',import.meta.url),'utf8');
 assert.match(sheet,/setPhase\('loadFailed'\)/);
 assert.match(sheet,/setPhase\(reportOutcome\(response\.status\)\);\n    \} catch \{ setPhase\('failed'\); \}/,'send failure keeps the form and note');
 assert.match(sheet,/phase === 'loadFailed' && <><p role="alert"/);
 assert.match(sheet,/<Button onClick=\{\(\) => void openSheet\(\)\}>\{errors\('tryAgain'\)\}<\/Button>/);
 assert.match(sheet,/busy\.current = false; setOpen\(false\)/);
 assert.doesNotMatch(sheet,/maxLength=\{280\}/,'character clamp is enforced in onChange');
 assert.match(sheet,/url\.searchParams\.delete\('report'\)/);
 assert.match(sheet,/window\.history\.replaceState/);
 assert.match(sheet,/if \(token !== loadToken\.current\) return;/, 'stale load responses are ignored');
});

test('the report POST route answers 201 including on an idempotent replay',()=>{
 const route=readFileSync(new URL('../src/app/api/posts/[id]/reports/route.ts',import.meta.url),'utf8');
 assert.match(route,/return NextResponse\.json\(\{id:data\},\{status:201/);
});

test('notification → link → Send and the service worker report action both use ?report=1',()=>{
 const sw=readFileSync(new URL('../public/sw.js',import.meta.url),'utf8');
 assert.match(sw,/event\.action === "report" \? "\?report=1" : ""/);
 assert.match(sw,/payload\.report === true/);
 const push=readFileSync(new URL('../src/lib/push/send.ts',import.meta.url),'utf8');
 assert.match(push,/wrongNumberReportEligible/);
 assert.match(push,/report:\s*true/);
 assert.match(readFileSync(new URL('../src/components/social/MealActivity.tsx',import.meta.url),'utf8'),/reportablePostIds/);
});