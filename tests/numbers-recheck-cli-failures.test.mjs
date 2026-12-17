import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,rmSync,existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {canonical,digest} from '../scripts/numbers/recheck/service.ts';

test('canonical plan hash is locale-independent and survives JSON persistence',()=>{
 const value={z:1,'ä':2,A:3,a:4,missing:undefined,array:[undefined,,null]};
 const compare=String.prototype.localeCompare;
 try{
  String.prototype.localeCompare=()=>{throw Error('locale sort used');};
  assert.equal(canonical(value),'{"A":3,"a":4,"array":[null,null,null],"z":1,"ä":2}');
  assert.equal(digest(value),digest(JSON.parse(JSON.stringify(value))));
 }finally{String.prototype.localeCompare=compare;}
 assert.throws(()=>canonical(undefined),/INVALID_CANONICAL_VALUE/);
});
for(const kind of ['hash','limit','custody','missing-command','transport','invalid-response'])test('restore CLI safely classifies '+kind,()=>{
 const root=mkdtempSync(join(tmpdir(),'number-cli-refusal-'));
 try{
  const out=join(root,'out'),bin=join(root,'bin'),planFile=join(root,'plan.json'),called=join(root,'called');mkdirSync(bin);
  const plan=kind==='limit'?Array.from({length:101},()=>({})):[];
  writeFileSync(planFile,JSON.stringify(plan),{mode:0o600});
  const program='#!/usr/bin/node\nconst fs=require("node:fs");fs.readFileSync(0,"utf8");fs.writeFileSync('+JSON.stringify(called)+',"yes");'+(kind==='transport'?'console.error("PRIVATE_DATABASE_DETAIL");process.exit(2);':kind==='invalid-response'?'console.log("PRIVATE_INVALID_RESPONSE");':'console.log("[]");');
  if(kind!=='missing-command')writeFileSync(join(bin,'psql'),program,{mode:0o700});
  const env={...process.env,PATH:bin,PGHOST:'127.0.0.1',PGPORT:'1',PGDATABASE:'offline',PGUSER:'offline'};
  if(kind==='custody')delete env.PGHOST;
  const run=spawnSync(process.execPath,['--import','./scripts/lib/server-only.mjs','--import','tsx','scripts/numbers/recheck/cli.ts','restore',out,planFile,kind==='hash'?'invalid':digest(plan)],{env,encoding:'utf8',timeout:10000});
  assert.equal(run.status,1);
  const failure=JSON.parse(readFileSync(join(out,'FAILED.json'),'utf8'));
  const expected={hash:'PLAN_SHA_MISMATCH',limit:'REPAIR_LIMIT',custody:'EXPLICIT_DATABASE_REQUIRED','missing-command':'TRANSPORT_START_FAILED',transport:'DATABASE_OPERATION_UNKNOWN','invalid-response':'INVALID_DATABASE_RESPONSE'}[kind];
  assert.equal(failure.errorCode,expected);
  assert.equal(failure.commitState,['transport','invalid-response'].includes(kind)?'UNKNOWN_INSPECT_PRIVATE_CAPTURE_NO_RETRY':'NO_WRITES');
  assert.equal(existsSync(called),['transport','invalid-response'].includes(kind));
  assert.doesNotMatch(run.stderr+run.stdout,/PRIVATE_DATABASE_DETAIL|PRIVATE_INVALID_RESPONSE/);
 }finally{rmSync(root,{recursive:true,force:true});}
});
