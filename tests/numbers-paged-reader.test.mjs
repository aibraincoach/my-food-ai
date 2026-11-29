import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
import {readRecords,pageSql,GUARD,childEnvironment} from '../scripts/numbers/mismatch-reader.mjs';
const bounds={read_only:'on',isolation:'repeatable read',statement_timeout:'5s',lock_timeout:'1s'};
const cursor=['11111111-1111-4111-8111-111111111111','22222222-2222-4222-8222-222222222222'];
const dir=()=>fs.mkdtempSync(path.join(os.tmpdir(),'mfa-paged-'));
test('pages advance across empty-food parents, including both kinds, on one sequential transaction',async()=>{
 const out=dir(),calls=[];let opens=0,active=0,max=0,finish=0;
 const pages=[{kind:'meal',count:200,cursor,rows:[]},{kind:'meal',count:1,cursor:[cursor[0],'33333333-3333-4333-8333-333333333333'],rows:[{order:[...cursor,2],row:{kind:'meal',meal:'33333333'}}]},{kind:'meal',count:0,cursor:null,rows:[]},{kind:'saved',count:1,cursor,rows:[{order:[...cursor,1],row:{kind:'saved',meal:'22222222'}}]},{kind:'saved',count:0,cursor:null,rows:[]}];
 try{const result=await readRecords({out,databaseUrl:'unused',template:"select :'kind',:'last_user',:'last_id';",open:()=>{opens++;return{query:async sql=>{calls.push(sql);max=Math.max(max,++active);await new Promise(r=>setTimeout(r,1));active--;return sql===GUARD?[JSON.stringify(bounds)]:sql==='commit;'?[]:[JSON.stringify(pages.shift())];},finish:async()=>finish++,abort:()=>assert.fail('unexpected abort')};}});
 assert.equal(opens,1);assert.equal(max,1);assert.equal(finish,1);assert.equal(result.pages.length,5);assert.deepEqual(result.rows.map(r=>r.kind),['meal','saved']);assert.ok(calls[1].includes('NULL'));assert.ok(calls[2].includes(cursor[1]));assert.match(calls[0],/repeatable read read only/);assert.equal(calls.at(-1),'commit;');assert.deepEqual(fs.readdirSync(out),['attempt.json']);
 }finally{fs.rmSync(out,{recursive:true,force:true});}
});
test('first page error aborts once, leaves only attempt and HOLD, and refuses a second connection',async()=>{
 const out=dir();let calls=0,aborts=0,opens=0;const open=()=>{opens++;return{query:async sql=>{calls++;if(sql===GUARD)return[JSON.stringify(bounds)];throw Object.assign(Error('psql_failed'),{sqlstate:'57014'});},abort:()=>aborts++,finish:()=>assert.fail('commit after failure')};};
 try{await assert.rejects(readRecords({out,databaseUrl:'unused',open}),/HOLD/);assert.equal(calls,2);assert.equal(aborts,1);assert.deepEqual(fs.readdirSync(out).sort(),['attempt.json','failure.json']);assert.equal(JSON.parse(fs.readFileSync(out+'/failure.json')).sqlstate,'57014');await assert.rejects(readRecords({out,databaseUrl:'unused',open}),/output_not_empty/);assert.equal(opens,1);}finally{fs.rmSync(out,{recursive:true,force:true});}
});
test('nonadvancing cursors and wrong bounds HOLD without partial results',async()=>{
 for(const wrongBounds of [false,true]){const out=dir();let calls=0;try{await assert.rejects(readRecords({out,databaseUrl:'unused',open:()=>({query:async()=>{calls++;return[JSON.stringify(calls===1?{...bounds,...(wrongBounds?{statement_timeout:'60s'}:{})}:{kind:'meal',count:1,cursor,rows:[{order:[...cursor,1],row:{kind:'meal'}}]})];},abort:()=>{},finish:()=>{}})}),/HOLD/);assert.equal(calls,wrongBounds?1:3);assert.ok(!fs.existsSync(out+'/summary.json'));}finally{fs.rmSync(out,{recursive:true,force:true});}}
});
test('cursor interpolation is UUID-only and database credentials are confined to child environment',()=>{
 assert.throws(()=>pageSql('',"meal';drop table posts",null));assert.throws(()=>pageSql('','meal',["';drop",cursor[1]]));
 assert.equal(pageSql(":'last_user'::uuid",'meal',null),'NULL::uuid');
 const env=childEnvironment('postgres://synthetic:private%24password@127.0.0.1:55762/postgres');assert.equal(env.PGPASSWORD,'private$password');assert.equal(env.PGPORT,'55762');assert.match(env.PGOPTIONS,/statement_timeout=5000/);
});
