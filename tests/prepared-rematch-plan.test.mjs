import {execFileSync} from 'node:child_process';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import test from'node:test';import assert from'node:assert/strict';import fs from'node:fs';import{prepareOneRematch}from'../scripts/fdc/prepare-one-rematch.mjs';
const snapshot={post:{id:'b404dbc7-1234-4321-8123-123456789012',user_id:'12345678-1234-4321-8123-123456789012',status:'ready',analysis_initialized_at:'2026-12-12',deleted_at:null,source_post_id:null},items:[{id:'12345678-1234-4321-8123-123456789013',source:'model',superseded_at:null,gtin:null,not_eaten_grams:null,portion_grams:650,name:'Curry laksa',nutrition:{source_ref:'2709146',calories:331.5,micronutrients:[]}}],jobs:[],comments:[],media:[{kind:'photo',not_eaten:false}],intake_logs:[],saved_meals:[]};const sql=fs.readFileSync(new URL('../scripts/numbers/11-rematch.sql',import.meta.url),'utf8');
test('one-meal source proposal keeps the existing writer/queue and exact compact snapshot guard',()=>{const text=prepareOneRematch(snapshot,sql);assert.ok(text.includes(sql.trim().slice(6,-7).trim()));assert.match(text,/actual is distinct from expected/);assert.match(text,/statement_timeout='5s'/);assert.match(text,/lock_timeout='1s'/);assert.equal((text.match(/insert into public.jobs/g)||[]).length,1);assert.ok(!text.includes('update public.item_nutrition'));});
test('changed meal/quantity/record, manual numbers, active job and user correction refuse before generating any write',()=>{for(const change of[s=>s.post.id='b504dbc7-1234-4321-8123-123456789012',s=>s.items[0].portion_grams=649,s=>s.items[0].nutrition.source_ref='123',s=>s.items[0].nutrition.calories=331.6,s=>Object.assign(s.items[0].nutrition,{source_ref:'2656858',calories:2275}),s=>s.items[0].nutrition.micronutrients=[{userEntered:true}],s=>s.jobs=[{status:'running'}],s=>s.comments=[{author:'user',reverted_at:null}]]){const s=structuredClone(snapshot);change(s);assert.throws(()=>prepareOneRematch(s,sql));}});

test('snapshot reads and generated guards use the same total order', () => {
 const capture=fs.readFileSync(new URL('../scripts/numbers/08-snapshot.sql',import.meta.url),'utf8');
 const guard=prepareOneRematch(snapshot,sql);
 const snapshotProjection=capture.match(/select (jsonb_build_object[\s\S]+?)\nfrom public\.posts p/)[1];
 const guardProjection=guard.match(/select (jsonb_build_object[\s\S]+?) into actual from public\.posts p/)[1];
 const normalize=expression=>expression.replaceAll("::jsonb",'').replace(/\s+/g,'');
 assert.equal(normalize(guardProjection),normalize(snapshotProjection));
 for(const query of [capture,guard]){
  assert.match(query,/jsonb_agg\(to_jsonb\(j\)\s*order by j\.created_at,\s*j\.id\)/);
  assert.match(query,/jsonb_agg\(to_jsonb\(s\)\s*order by s\.id\)/);
 }
});

test('original snapshot JSON keeps large phash, decimal and timestamp text in the guard', () => {
 const exact=JSON.stringify(snapshot)
  .replace('"not_eaten":false','"not_eaten":false,"phash":-9223372036854775807')
  .replace('"calories":331.5','"calories":331.5000')
  .replace('"analysis_initialized_at":"2026-12-12"','"analysis_initialized_at":"2026-12-12T19:42:00.123456+00:00"');
 const generated=prepareOneRematch(exact,sql);
 assert.ok(generated.includes(exact));
 assert.throws(()=>prepareOneRematch(JSON.parse(exact),sql),/Unsafe numeric snapshot/);
 assert.throws(()=>prepareOneRematch(exact.replace('331.5000','331.6000'),sql),/331\.5 kcal from reference 2709146/);
});

test('CLI reads a private snapshot and writes the exact guard to private SQL', () => {
 const directory=fs.mkdtempSync(join(tmpdir(),'prepared-rematch-fixture-'));
 try{
  const input=join(directory,'snapshot.json'),output=join(directory,'guard.sql');
  const exact=JSON.stringify(snapshot).replace('"not_eaten":false','"not_eaten":false,"phash":9223372036854775807');
  fs.writeFileSync(input,exact,{mode:0o600});
  const cli=fileURLToPath(new URL('../scripts/fdc/prepare-one-rematch.mjs',import.meta.url));
  execFileSync(process.execPath,[cli,input,output],{timeout:5000});
  assert.equal(fs.readFileSync(output,'utf8'),prepareOneRematch(exact,sql));
  assert.equal(fs.statSync(output).mode&0o777,0o600);
 }finally{
  fs.rmSync(directory,{recursive:true,force:true});
 }
});
