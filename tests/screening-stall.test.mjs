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
  assert.deepEqual(notices.map(notice => notice.target), ['cursor-builder@myfoodai', 'intake-lead@myfoodai']);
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
 const rig=fakeRig({existing:new Set(['qitem-screening-stall-7-cursor-builder','qitem-screening-stall-7-intake-lead'])}),{io}=quiet();
 assert.equal(main([],{read:()=>stalled,spawn:rig.spawn,now,...io}),2);
 assert.equal(rig.creates().length,0);
 assert.equal(rig.calls.length,2);
});

test('a failed queue create keeps exit 2 and says which seat was not reached',()=>{
 const rig=fakeRig({createStatus:1}),{err,io}=quiet();
 assert.equal(main([],{read:()=>stalled,spawn:rig.spawn,now,...io}),2);
 assert.equal(rig.creates().length,2);
 assert.deepEqual(err,['Photo screening stall alarm delivery failed for cursor-builder','Photo screening stall alarm delivery failed for intake-lead']);
});

test('a check that cannot run queues one urgent broken alert per seat, with our own message',()=>{
 const rig=fakeRig(),{err,io}=quiet();
 const read=()=>readCounts({env:{SUPABASE_DB_URL:'postgresql://u:p@aws-0-x.pooler.supabase.com:6543/postgres',MFA_PSQL:'/nonexistent/psql'}});
 assert.equal(main([],{read,spawn:rig.spawn,now,...io}),1);
 assert.deepEqual(err,['Photo screening check failed · psql not found']);
 const creates=rig.creates();
 assert.deepEqual(creates.map(c=>c.args[c.args.indexOf('--id')+1]),['qitem-screening-broken-7-cursor-builder','qitem-screening-broken-7-intake-lead']);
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
 assert.deepEqual(err,['Photo screening stall alarm delivery failed for cursor-builder','Photo screening stall alarm delivery failed for intake-lead']);
 const q=quiet();
 assert.equal(main([],{read:()=>{throw Error('x')},spawn,now,...q.io}),1);
 assert.deepEqual(q.err,['Photo screening check failed · Unexpected error (Error)','Photo screening broken alarm delivery failed for cursor-builder','Photo screening broken alarm delivery failed for intake-lead']);
});

test('one seat failing still pages the other',()=>{
 const {err,io}=quiet();let creates=0;
 const spawn=(command,args)=>{if(args[1]==='show')return {status:1};creates++;if(args.includes('cursor-builder@myfoodai'))throw Error('down');return {status:0};};
 assert.equal(main([],{read:()=>stalled,spawn,now,...io}),2);
 assert.equal(creates,2);
 assert.deepEqual(err,['Photo screening stall alarm delivery failed for cursor-builder']);
});

test('a broken alert already queued this half hour is not queued again',()=>{
 const rig=fakeRig({existing:new Set(['qitem-screening-broken-7-cursor-builder','qitem-screening-broken-7-intake-lead'])}),{io}=quiet();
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

// #1906: outage start and end rows ride on the same screening read.
const outageRead=(fdcOutage,fdcWaiting=9)=>({...stalled,fdcOutage,fdcWaiting});
// A fake rig that remembers created ids, so a second run dedups like the real queue.
function trackingRig({createStatus=0}={}){
 const existing=new Set(),calls=[];
 const spawn=(command,args,options)=>{
  calls.push({command,args,input:options?.input});
  if(args[1]==='show')return {status:existing.has(args[2])?0:1};
  if(args[1]==='create'){
   if(createStatus!==0)return {status:createStatus};
   existing.add(args[args.indexOf('--id')+1]);
   return {status:0};
  }
  return {status:1};
 };
 return {spawn,calls,existing,creates:()=>calls.filter(c=>c.args[1]==='create'),
  outageCreates:()=>calls.filter(c=>c.args[1]==='create'&&String(c.args[c.args.indexOf('--id')+1]).startsWith('qitem-fdc-outage-'))};
}
const arg=(call,name)=>call.args[call.args.indexOf(name)+1];

test('an outage start row is queued once per transition to the planner and intake-lead',()=>{
 const rig=trackingRig(),{io}=quiet();
 const started='2026-12-20T15:43:00Z';
 const read=()=>outageRead({active:true,startedAt:started,endedAt:null});
 assert.equal(main([],{read,spawn:rig.spawn,now,...io}),2);
 const creates=rig.outageCreates();
 assert.deepEqual(creates.map(c=>arg(c,'--destination')),['plan-planner@myfoodai','intake-lead@myfoodai']);
 const epoch=Math.floor(Date.parse(started)/1000);
 assert.deepEqual(creates.map(c=>arg(c,'--id')),[
  `qitem-fdc-outage-start-${epoch}-plan-planner`,`qitem-fdc-outage-start-${epoch}-intake-lead`]);
 assert.ok(creates.every(c=>arg(c,'--summary')==='USDA FoodData Central outage: meals are waiting'));
 assert.ok(creates.every(c=>c.input.startsWith('USDA FoodData Central outage started at 2026-12-20T15:43:00Z · 9 meals waiting.')));
 assert.equal(main([],{read,spawn:rig.spawn,now,...io}),2);
 assert.equal(rig.outageCreates().length,2,'second run with the same started_at sends nothing');
});

test('an outage end row is queued once per transition',()=>{
 const rig=trackingRig(),{io}=quiet();
 const ended='2026-12-20T16:10:00Z';
 const read=()=>outageRead({active:false,startedAt:null,endedAt:ended});
 assert.equal(main([],{read,spawn:rig.spawn,now,...io}),2);
 const creates=rig.outageCreates();
 const epoch=Math.floor(Date.parse(ended)/1000);
 assert.deepEqual(creates.map(c=>arg(c,'--destination')),['plan-planner@myfoodai','intake-lead@myfoodai']);
 assert.deepEqual(creates.map(c=>arg(c,'--id')),[
  `qitem-fdc-outage-end-${epoch}-plan-planner`,`qitem-fdc-outage-end-${epoch}-intake-lead`]);
 assert.ok(creates.every(c=>arg(c,'--summary')==='USDA FoodData Central outage ended'));
 assert.ok(creates.every(c=>c.input.startsWith('USDA FoodData Central outage ended at 2026-12-20T16:10:00Z. Waiting meals are being released')));
 assert.equal(main([],{read,spawn:rig.spawn,now,...io}),2);
 assert.equal(rig.outageCreates().length,2,'second run with the same ended_at sends nothing');
});

test('an unannounced start and end in one run sends both once, and a new outage gets new rows',()=>{
 const rig=trackingRig(),{io}=quiet();
 const first=()=>outageRead({active:false,startedAt:'2026-12-20T15:43:00Z',endedAt:'2026-12-20T16:10:00Z'});
 assert.equal(main([],{read:first,spawn:rig.spawn,now,...io}),2);
 const creates=rig.outageCreates();
 assert.equal(creates.length,4);
 assert.deepEqual(creates.map(c=>arg(c,'--id').split('-').slice(0,4).join('-')),
  ['qitem-fdc-outage-start','qitem-fdc-outage-start','qitem-fdc-outage-end','qitem-fdc-outage-end']);
 assert.equal(main([],{read:first,spawn:rig.spawn,now,...io}),2);
 assert.equal(rig.outageCreates().length,4,'same transitions send nothing more');
 const second=()=>outageRead({active:true,startedAt:'2026-12-21T09:00:00Z',endedAt:'2026-12-20T16:10:00Z'});
 assert.equal(main([],{read:second,spawn:rig.spawn,now,...io}),2);
 assert.equal(rig.outageCreates().length,6,'a new started_at sends a new start to both seats');
 assert.ok(rig.outageCreates().slice(4).every(c=>arg(c,'--id').includes(`start-${Math.floor(Date.parse('2026-12-21T09:00:00Z')/1000)}`)));
});

test('a stale ended_at from a previous outage does not send an end row while active',()=>{
 const rig=trackingRig(),{io}=quiet();
 const read=()=>outageRead({active:true,startedAt:'2026-12-21T09:00:00Z',endedAt:'2026-12-20T16:10:00Z'});
 assert.equal(main([],{read,spawn:rig.spawn,now,...io}),2);
 const creates=rig.outageCreates();
 assert.equal(creates.length,2);
 assert.ok(creates.every(c=>arg(c,'--id').includes('outage-start-')));
 assert.ok(creates.every(c=>c.input.startsWith('USDA FoodData Central outage started at 2026-12-21T09:00:00Z')));
});

test('an outage state without a boolean active flag is treated as unreadable',()=>{
 const rig=trackingRig(),{err,io}=quiet();
 const read=()=>outageRead({startedAt:'2026-12-20T15:43:00Z',endedAt:null});
 assert.equal(main([],{read,spawn:rig.spawn,now,...io}),2);
 assert.ok(err.includes('USDA outage status unavailable'));
 assert.equal(rig.outageCreates().length,0);
});

test('an outage row delivery failure never changes the exit code',()=>{
 const rig=trackingRig({createStatus:1}),{err,io}=quiet();
 assert.equal(main([],{read:()=>outageRead({active:true,startedAt:'2026-12-20T15:43:00Z',endedAt:null}),spawn:rig.spawn,now,...io}),2);
 assert.ok(err.includes('USDA outage message delivery failed for start:plan-planner'));
 assert.ok(err.includes('USDA outage message delivery failed for start:intake-lead'));
 const clear=()=>({pending:0,stale:0,oldestSeconds:null,failed:0,fdcOutage:{active:true,startedAt:'2026-12-20T15:43:00Z',endedAt:null},fdcWaiting:9});
 const q=quiet();
 assert.equal(main([],{read:clear,spawn:rig.spawn,now,...q.io}),0,'delivery failure keeps a clear exit 0');
 assert.ok(q.err.includes('USDA outage message delivery failed for start:plan-planner'));
});

test('a malformed outage read is logged and never suppresses a stall or broken page',()=>{
 const rig=trackingRig(),{err,io}=quiet();
 assert.equal(main([],{read:()=>outageRead('bad'),spawn:rig.spawn,now,...io}),2);
 assert.ok(err.includes('USDA outage status unavailable'));
 assert.deepEqual(rig.creates().filter(c=>arg(c,'--id').startsWith('qitem-screening-stall-')).map(c=>arg(c,'--destination')),
  ['cursor-builder@myfoodai','intake-lead@myfoodai']);
 const q=quiet(),broken=trackingRig();
 assert.equal(main([],{read:()=>{throw Error('read failed')},spawn:broken.spawn,now,...q.io}),1);
 assert.ok(q.err.includes('Photo screening check failed · Unexpected error (Error)'));
 assert.equal(broken.creates().filter(c=>arg(c,'--id').startsWith('qitem-screening-broken-')).length,2);
 const badWaiting=()=>({...stalled,fdcOutage:{active:true,startedAt:'2026-12-20T15:43:00Z',endedAt:null},fdcWaiting:'9'});
 const r=quiet(),rig2=trackingRig();
 assert.equal(main([],{read:badWaiting,spawn:rig2.spawn,now,...r.io}),2);
 assert.ok(r.err.includes('USDA outage status unavailable'));
 assert.equal(rig2.outageCreates().length,0);
});

test('--dry-run prints the outage rows to stderr and sends nothing',()=>{
 let spawned=0;
 const spawn=()=>{spawned++;return {status:0};};
 const {out,err,io}=quiet();
 assert.equal(main(['--dry-run'],{spawn,now,...io}),2);
 assert.equal(spawned,0,'dry run never calls rig');
 assert.equal(out.length,3,'screening summary and its two stall rows stay on stdout');
 assert.ok(out.slice(1).every(line=>JSON.parse(line).priority==='urgent'));
 const notices=err.map(line=>JSON.parse(line));
 assert.equal(notices.length,4);
 assert.deepEqual(notices.map(n=>n.target),['plan-planner@myfoodai','intake-lead@myfoodai','plan-planner@myfoodai','intake-lead@myfoodai']);
 assert.ok(notices.every(n=>n.priority==='routine'&&n.id.startsWith('qitem-fdc-outage-')));
 assert.match(notices[0].body,/outage started at 2026-12-20T15:43:00Z · 9 meals waiting/);
 assert.match(notices[2].body,/outage ended at 2026-12-20T16:10:00Z/);
});

test('one run reads production once and that read includes the outage state',()=>{
 let reads=0;
 const {io}=quiet(),rig=trackingRig();
 const read=()=>{reads++;return outageRead({active:false,startedAt:'2026-12-20T15:43:00Z',endedAt:null});};
 assert.equal(main([],{read,spawn:rig.spawn,now,...io}),2);
 assert.equal(reads,1,'exactly one read per run');
 let spawns=0,input='';
 const spawn=(command,args,options)=>{spawns++;input=options.input;return {status:0,stdout:JSON.stringify({
  pending:0,stale:0,oldestSeconds:null,failed:0,
  fdcOutage:{active:true,startedAt:'2026-12-20T15:43:00Z',endedAt:null},fdcWaiting:9})};};
 const counts=readCounts({env:{SUPABASE_DB_URL:'postgresql://u:p@aws-0-x.pooler.supabase.com:6543/postgres'},spawn});
 assert.equal(spawns,1,'one psql call, no second connection');
 assert.match(input,/fdc_outage_state/);
 assert.match(input,/fdc: unavailable/);
 assert.match(input,/read only/);
 assert.deepEqual(counts.fdcOutage,{active:true,startedAt:'2026-12-20T15:43:00Z',endedAt:null});
 assert.equal(counts.fdcWaiting,9);
});

// 2026-12-20 fix: screens on failed posts with no analyze job are not stalls;
// waiting meals count queued and running outage jobs; pages go to cursor-builder.
test('the stall query excludes failed posts with no analyze job, keeps waiting ones, and counts running outage jobs',()=>{
 let input='',spawns=0;
 const spawn=(command,args,options)=>{spawns++;input=options.input;return {status:0,stdout:JSON.stringify({
  pending:0,stale:0,oldestSeconds:null,failed:0,
  fdcOutage:{active:true,startedAt:'2026-12-20T15:43:00Z',endedAt:null},fdcWaiting:10})};};
 readCounts({env:{SUPABASE_DB_URL:'postgresql://u:p@aws-0-x.pooler.supabase.com:6543/postgres'},spawn});
 assert.equal(spawns,1);
 // Failed post with no queued/running analyze job drops out; one with a queued
 // or running analyze job stays; deleted posts stay excluded.
 assert.match(input,/p\.status='failed' and not exists \(\s*select 1 from public\.jobs j where j\.post_id=p\.id and j\.kind='analyze' and j\.status in \('queued','running'\)\)/);
 assert.match(input,/p\.deleted_at is null/);
 // Waiting meals count queued and running outage jobs on non-deleted posts.
 assert.match(input,/'fdcWaiting', \(select count\(\*\)::int from public\.jobs j join public\.posts p on p\.id=j\.post_id\s+where j\.status in \('queued','running'\) and j\.error='fdc: unavailable' and p\.deleted_at is null\)/);
 assert.match(input,/begin read only/);
});

test('a clear run with no pending screens exits 0',()=>{
 const {io}=quiet(),rig=trackingRig();
 const read=()=>({pending:0,stale:0,oldestSeconds:null,failed:0,fdcOutage:{active:false,startedAt:'2026-12-20T15:43:00Z',endedAt:null},fdcWaiting:10});
 assert.equal(main([],{read,spawn:rig.spawn,now,...io}),0);
 assert.equal(rig.creates().filter(c=>arg(c,'--id').startsWith('qitem-screening-stall-')).length,0);
});
