import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {digest} from '../scripts/drink-recompute/service.ts';

// The child is the real CLI; only psql is an owned script. No database exists.
test('real CLI distinguishes local refusal from uncertain transport without revealing private inputs',async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'drink-private-cli-'));
 const bin=path.join(root,'bin'),marker=path.join(root,'transport-started');
 const plan={version:1,meals:[],excluded:{}},sha=digest(plan),planFile=path.join(root,'plan.private.json');
 try{
  await fs.mkdir(bin);await fs.writeFile(planFile,JSON.stringify(plan),{mode:0o600});
  const setPsql=async body=>fs.writeFile(path.join(bin,'psql'),'#!/usr/bin/node\n'+`require('node:fs').writeFileSync(${JSON.stringify(marker)},'called');require('node:fs').readFileSync(0,'utf8');`+body,{mode:0o700});
  await setPsql('console.log(JSON.stringify({meals:[],daysBefore:[],daysAfter:[]}));');
  const invoke=(args,env={})=>spawnSync(process.execPath,['--import','./scripts/lib/server-only.mjs','--import','tsx','scripts/drink-recompute/cli.ts',...args],{encoding:'utf8',timeout:8000,env:{...process.env,PATH:bin,PGHOST:'127.0.0.1',PGPORT:'1',PGDATABASE:'scripted_only',PGUSER:'scripted_only',PGPASSWORD:'PRIVATE_DATABASE_PASSWORD',...env}});
  const absent=async file=>assert.rejects(fs.stat(file),{code:'ENOENT'});
  const failed=async(name,result,code,state,phase='apply')=>{
   assert.equal(result.status,1);assert.doesNotMatch(result.stdout+result.stderr,/PRIVATE_DATABASE_PASSWORD|PRIVATE_PROVIDER_TEXT/);assert.ok(!result.stderr.includes(root));
   const folder=path.join(root,name),report=JSON.parse(await fs.readFile(path.join(folder,'FAILED.json'),'utf8'));
   assert.deepEqual(report,{pass:false,phase,commitState:state,errorCode:code});assert.equal((await fs.stat(path.join(folder,'FAILED.json'))).mode&0o777,0o600);await absent(path.join(folder,'RESULT.json'));
  };
  for(const [name,target,reviewed,extra,code]of[
   ['no-custody',planFile,sha,{PGHOST:''},'EXPLICIT_DATABASE_CUSTODY_REQUIRED'],
   ['wrong-hash',planFile,'wrong',{},'APPROVAL_HASH_MISMATCH'],
   ['missing-plan',path.join(root,'PRIVATE_PROVIDER_TEXT'),sha,{},'PRIVATE_PLAN_REQUIRED'],
  ]){
   await failed(name,invoke(['apply',target,reviewed,path.join(root,name)],extra),code,'BEFORE_TRANSPORT');await absent(marker);await absent(path.join(root,name,'stdout.private'));await absent(path.join(root,name,'stderr.private'));
  }
  await failed('restore-refusal',invoke(['restore',planFile,'wrong',path.join(root,'restore-refusal')]),'APPROVAL_HASH_MISMATCH','BEFORE_TRANSPORT','restore');await absent(marker);
  const badJson=path.join(root,'invalid.private.json');await fs.writeFile(badJson,'PRIVATE_PROVIDER_TEXT',{mode:0o600});
  await failed('invalid-json',invoke(['apply',badJson,sha,path.join(root,'invalid-json')]),'INVALID_PLAN_JSON','BEFORE_TRANSPORT');await absent(marker);
  const nonprivate=path.join(root,'world-readable.json');await fs.writeFile(nonprivate,JSON.stringify(plan),{mode:0o644});
  await failed('nonprivate',invoke(['apply',nonprivate,sha,path.join(root,'nonprivate')]),'PRIVATE_PLAN_REQUIRED','BEFORE_TRANSPORT');await absent(marker);
  for(const [args,folder]of[
   [['count',path.relative(process.cwd(),path.join(root,'relative-count'))],'relative-count'],
   [['apply',planFile,sha,path.relative(process.cwd(),path.join(root,'relative-output'))],'relative-output'],
   [['apply',path.relative(process.cwd(),planFile),sha,path.join(root,'relative-plan')],'relative-plan'],
  ]){const r=invoke(args);assert.equal(r.status,1);assert.match(r.stderr,/ABSOLUTE_PRIVATE_PATH_REQUIRED/);await absent(path.join(root,folder));await absent(marker);}
  // The configured executable can fail to start before any database transport.
  await fs.unlink(path.join(bin,'psql'));
  await failed('missing-psql',invoke(['apply',planFile,sha,path.join(root,'missing-psql')]),'TRANSPORT_START_FAILED','BEFORE_TRANSPORT');await absent(marker);
  for(const [name,body,code,operation='apply']of[
   ['db-error',"console.error('PRIVATE_PROVIDER_TEXT');process.exit(1);",'DATABASE_OPERATION_FAILED'],
   ['invalid-response',"console.log('PRIVATE_PROVIDER_TEXT');",'INVALID_DATABASE_RESPONSE'],
   ['restore-response',"console.log('PRIVATE_PROVIDER_TEXT');",'INVALID_DATABASE_RESPONSE','restore'],
   ['lost-readback',`require('node:fs').writeFileSync(${JSON.stringify(path.join(root,'lost-readback','readback.private.json'))},'existing');console.log(JSON.stringify({meals:[]}));`,'OUTPUT_WRITE_FAILED'],
  ]){
   await setPsql(body);await failed(name,invoke([operation,planFile,sha,path.join(root,name)]),code,'UNKNOWN_INSPECT_PRIVATE_LOGS_NO_AUTO_RETRY',operation);assert.equal(await fs.readFile(marker,'utf8'),'called');await fs.unlink(marker);
   assert.equal((await fs.stat(path.join(root,name,'stdout.private'))).mode&0o777,0o600);assert.equal((await fs.stat(path.join(root,name,'stderr.private'))).mode&0o777,0o600);
  }
  await setPsql('console.log(JSON.stringify({readyMealCount:511,meals:[]}));');
  const count=invoke(['count',path.join(root,'count-page')]);assert.equal(count.status,0);
  const counted=JSON.parse(await fs.readFile(path.join(root,'count-page','count.private.json'),'utf8'));
  assert.equal(counted.readyMealCount,511);assert.equal(counted.page.complete,true);assert.equal(counted.page.selected,0);
  await fs.unlink(marker);
  await failed('invalid-cursor',invoke(['count',path.join(root,'invalid-cursor'),"not-a-uuid"]),'INVALID_PAGE','READ_ONLY','count');await absent(marker);

 }finally{await fs.rm(root,{recursive:true,force:true});}
});
