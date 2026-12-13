import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import {run} from '../tools/screening-stall.mjs';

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
  const result = spawnSync(process.execPath, [script, '--dry-run'], { encoding: 'utf8', timeout: 5_000 });
  assert.equal(result.status, 2, result.stderr);
  const [summary, ...deliveries] = result.stdout.trim().split('\n');
  assert.match(summary, /stale>10m=1/);
  const notices = deliveries.map(line => JSON.parse(line));
  assert.deepEqual(notices.map(notice => notice.target), ['build-builder@myfoodai', 'intake-lead@myfoodai']);
  assert.ok(notices.every(notice => notice.priority === 'urgent' && notice.body.startsWith(summary)));
});
