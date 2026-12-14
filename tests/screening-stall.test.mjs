import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
// Subprocess runs cannot reach the real rig queue, whatever their arguments.
import {assess,readCounts,run,safeMessage} from '../tools/lib/screening-stall.mjs';
import {main} from '../tools/lib/screening-stall-alarm.mjs';

const NO_RIG={...process.env,PATH:'/nonexistent'};

test('clear and recent-only screening are exit 0',()=>{
 for(const counts of [{pending:0,stale:0,oldestSeconds:null,failed:0},{pending:1,stale:0,oldestSeconds:600,failed:0}]){
  const lines=[];
  assert.equal(run({read:()=>counts,write:line=>lines.push(line)}),0);
  assert.equal(lines.length,1);
  assert.match(lines[0],/screening clear/);
 }
});

test('one old pending photo or a terminal failure is exit 2',()=>{
 for(const counts of [{pending:1,stale:1,oldestSeconds:601,failed:0},{pending:1,stale:0,oldestSeconds:100,failed:1}]){
  const lines=[];
  assert.equal(run({read:()=>counts,write:line=>lines.push(line)}),2);
  assert.equal(lines.length,1);
  assert.match(lines[0],/screening stalled/);
 }
});

test('an invalid read cannot report clear',()=>{
 assert.throws(()=>run({read:()=>({pending:0,stale:1,oldestSeconds:null,failed:0}),write:()=>assert.fail()}),/Invalid screening aggregate/);
});

test('a stalled dry run describes both queue deliveries and exits 2', () => {
  const script = fileURLToPath(new URL('../tools/screening-stall-alarm.mjs', import.meta.url));
  const result = spawnSync(process.execPath, [script, '--dry-run'], { encoding: 'utf8', timeout: 5_000, env: NO_RIG });
  assert.equal(result.status, 2, result.stderr);
  const [summary, ...deliveries] = result.stdout.trim().split('\n');
  assert.match(summary, /stale>10m=1/);
  const notices = deliveries.map(line => JSON.parse(line));
  assert.deepEqual(notices.map(notice => notice.target), ['build-builder@myfoodai', 'intake-lead@myfoodai']);
  assert.ok(notices.every(notice => notice.priority === 'urgent' && notice.body.startsWith(summary)));
});


const stalled={pending:1,stale:1,oldestSeconds:601,failed:0};
// A fake rig: `show` answers from the set of existing ids, `create` succeeds unless told to fail.
function fakeRig({existing=new Set(),createStatus=0}={}){
 const calls=[];
 const spawn=(command,args,options)=>{
  calls.push({command,args,input:options?.input});
  if(args[1]==='show')return {status:existing.has(args[2])?0:1};
  return {status:createStatus};
 };
 return {spawn,calls,creates:()=>calls.filter(c=>c.args[1]==='create')};
}
const quiet=()=>{const out=[],err=[];return {out,err,io:{out:l=>out.push(l),err:l=>err.push(l)}};};
const now=()=>1_800_000*7;

test('an alert already queued this half hour is not queued again',()=>{
 const rig=fakeRig({existing:new Set(['qitem-screening-stall-7-build-builder','qitem-screening-stall-7-intake-lead'])}),{io}=quiet();
 assert.equal(main([],{read:()=>stalled,spawn:rig.spawn,now,...io}),2);
 assert.equal(rig.creates().length,0);
 assert.equal(rig.calls.length,2);
});

test('a failed queue create keeps exit 2 and says which seat was not reached',()=>{
 const rig=fakeRig({createStatus:1}),{err,io}=quiet();
 assert.equal(main([],{read:()=>stalled,spawn:rig.spawn,now,...io}),2);
 assert.equal(rig.creates().length,2);
 assert.deepEqual(err,['Photo screening stall alarm delivery failed for build-builder','Photo screening stall alarm delivery failed for intake-lead']);
});

test('a check that cannot run queues one urgent broken alert per seat, with our own message',()=>{
 const rig=fakeRig(),{err,io}=quiet();
 const read=()=>readCounts({env:{SUPABASE_DB_URL:'postgresql://u:p@aws-0-x.pooler.supabase.com:6543/postgres',MFA_PSQL:'/nonexistent/psql'}});
 assert.equal(main([],{read,spawn:rig.spawn,now,...io}),1);
 assert.deepEqual(err,['Photo screening check failed · psql not found']);
 const creates=rig.creates();
 assert.deepEqual(creates.map(c=>c.args[c.args.indexOf('--id')+1]),['qitem-screening-broken-7-build-builder','qitem-screening-broken-7-intake-lead']);
 assert.ok(creates.every(c=>c.args.includes('urgent')&&c.input.startsWith('Photo screening check failed · psql not found')));
 // Missing configuration is broken too, and an unexpected error never leaks its text.
 const second=fakeRig(),q2=quiet();
 assert.equal(main([],{read:()=>readCounts({env:{}}),spawn:second.spawn,now,...q2.io}),1);
 assert.deepEqual(q2.err,['Photo screening check failed · Missing database configuration']);
 const third=fakeRig(),q3=quiet();
 assert.equal(main([],{read:()=>{throw Error('postgresql://u:secret@host failed')},spawn:third.spawn,now,...q3.io}),1);
 assert.deepEqual(q3.err,['Photo screening check failed · Unexpected error (Error)']);
 assert.equal(third.creates().length,2);
});

test('a rejected argument exits 1 and queues nothing',()=>{
 const rig=fakeRig(),{err,io}=quiet();
 assert.equal(main(['--now'],{read:()=>stalled,spawn:rig.spawn,now,...io}),1);
 assert.equal(rig.calls.length,0);
 assert.deepEqual(err,['Expected no argument or --dry-run']);
});

test('a negative age fails closed and points at the clock',()=>{
 assert.throws(()=>assess({pending:1,stale:0,oldestSeconds:-5,failed:0}),/Negative pending age · check the server clock/);
});

test('a throw while delivering never lowers 2 or raises a broken alert',()=>{
 const {err,io}=quiet(),spawn=()=>{throw Error('spawn exploded')};
 assert.equal(main([],{read:()=>stalled,spawn,now,...io}),2);
 assert.deepEqual(err,['Photo screening stall alarm delivery failed for build-builder','Photo screening stall alarm delivery failed for intake-lead']);
 const q=quiet();
 assert.equal(main([],{read:()=>{throw Error('x')},spawn,now,...q.io}),1);
 assert.deepEqual(q.err,['Photo screening check failed · Unexpected error (Error)','Photo screening broken alarm delivery failed for build-builder','Photo screening broken alarm delivery failed for intake-lead']);
});

test('one seat failing still pages the other',()=>{
 const {err,io}=quiet();let creates=0;
 const spawn=(command,args)=>{if(args[1]==='show')return {status:1};creates++;if(args.includes('build-builder@myfoodai'))throw Error('down');return {status:0};};
 assert.equal(main([],{read:()=>stalled,spawn,now,...io}),2);
 assert.equal(creates,2);
 assert.deepEqual(err,['Photo screening stall alarm delivery failed for build-builder']);
});

test('a broken alert already queued this half hour is not queued again',()=>{
 const rig=fakeRig({existing:new Set(['qitem-screening-broken-7-build-builder','qitem-screening-broken-7-intake-lead'])}),{io}=quiet();
 assert.equal(main([],{read:()=>readCounts({env:{}}),spawn:rig.spawn,now,...io}),1);
 assert.equal(rig.creates().length,0);
});

test('the alarm runs when started through a symlink',t=>{
 const script=fileURLToPath(new URL('../tools/screening-stall-alarm.mjs',import.meta.url));
 const dir=mkdtempSync(join(tmpdir(),'stall-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));
 const link=join(dir,'alarm.mjs');symlinkSync(script,link);
 const result=spawnSync(process.execPath,[link,'--dry-run'],{encoding:'utf8',timeout:5_000,env:NO_RIG});
 assert.equal(result.status,2,result.stderr);assert.match(result.stdout,/stale>10m=1/);
});

// The bin has no "am I the main module" check that could fail open, so a
// wrapper that imports it (here node -e) still runs the alarm and exits 2.
test('the alarm runs when a wrapper imports it',()=>{
 const script=new URL('../tools/screening-stall-alarm.mjs',import.meta.url).href;
 const result=spawnSync(process.execPath,['--input-type=module','-e',`process.argv.splice(1,process.argv.length-1,'wrapper','--dry-run');await import(${JSON.stringify(script)});`],{encoding:'utf8',timeout:5_000,env:NO_RIG});
 assert.equal(result.status,2,result.stderr);assert.match(result.stdout,/stale>10m=1/);
});

test('a database read that parses to something other than an object is a clear check error',()=>{
 for(const stdout of ['null','[]','7','"x"']){
  const spawn=()=>({status:0,stdout});
  assert.throws(()=>readCounts({env:{SUPABASE_DB_URL:'postgresql://u:p@aws-0-x.pooler.supabase.com:6543/postgres'},spawn}),{message:'Screening aggregate was not an object'},stdout);
 }
});
test('an unexpected error logs its class name and nothing it carries',()=>{
 assert.equal(safeMessage(new TypeError('postgresql://u:secret@host/db')),'Unexpected error (TypeError)');
 const odd=new Error('x');odd.name='postgresql://u:secret@host';
 assert.equal(safeMessage(odd),'Unexpected error');
 assert.equal(safeMessage('postgresql://u:secret@host'),'Unexpected error');
});

// #1757 rebase (planner 02:57Z): the alarm counts uploads only. Backfill rows
// (#1689) are historical photos that stay visible while pending, so a pending
// backfill must never page anyone. The filter lives in the one shared query.
test('the stall query leaves out pending backfill rows, schema-tolerantly',()=>{
  let sent;
  const spawn=(_cmd,_args,options)=>{sent=options.input;return {status:0,stdout:'{}',stderr:''};};
  try{readCounts({env:{SUPABASE_DB_URL:'postgresql://u:p@aws-0-x.pooler.supabase.com:6543/postgres',PATH:'/nonexistent'},spawn});}catch{}
  assert.ok(sent,'the query reached psql');
  const pending=sent.slice(sent.indexOf('with pending as'),sent.indexOf('), failed as'));
  assert.match(pending,/and to_jsonb\(s\)->>'origin' is distinct from 'backfill'/);
});
