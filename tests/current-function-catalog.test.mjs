import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {effectiveFunctions} from './fixtures/sql-functions.mjs';
import {hiddenNameBaseFunctions,writerPlan,repairCopyPlan,savedSerializationPlan} from '../scripts/lib/hidden-name-writers.mjs';
import {leftoversCompositionPlan} from '../scripts/lib/leftovers-snapshot-composition.mjs';
import {assertFunctionCatalog,recordWriterKeys,currentEffectiveFunctions} from './fixtures/current-function-catalog.mjs';
const root=new URL('../supabase/migrations/',import.meta.url).pathname;
const current=currentEffectiveFunctions(root),old=effectiveFunctions(root,file=>file.endsWith('/0084_structured_comment_messages.sql')?readFileSync(file,'utf8'):'');
const digest=body=>createHash('md5').update(body).digest('hex');
test('omitting restoration of any real0084 record writer fails descriptor parity',()=>{
 for(const signature of recordWriterKeys){
  const live=current.get(signature),historical=old.get(signature);assert.ok(live&&historical,signature);
  const before=[{signature,body_md5:digest(live.body),owner:'postgres',config:['search_path=public, pg_temp'],acl:[]}];
  const stale=[{...before[0],body_md5:digest(historical.body)}];
  assert.notEqual(stale[0].body_md5,before[0].body_md5,signature);
  assert.throws(()=>assertFunctionCatalog(before,stale),/timed history must restore/);
  assert.throws(()=>assertFunctionCatalog(before,[]),/timed history must restore/);
  assert.throws(()=>assertFunctionCatalog(before,[...before,{...before[0],signature:'extra()'}]),/timed history must restore/);
  assertFunctionCatalog(before,before);
 }
});

test('all six current writer expectations include the 0125 hidden-name transform',()=>{
 for(const signature of recordWriterKeys){
  const live=current.get(signature);assert.match(live.body,/name_ja/);
  const base=hiddenNameBaseFunctions(root).get(signature);
  assert.notEqual(digest(live.body),digest(base.body),signature);
 }
});
test('catalog descriptor parity refuses body, definition, owner, config and ACL drift',()=>{
 const before=[{signature:'f()',body_md5:'body',definition_md5:'definition',owner:'postgres',config:['search_path=public'],acl:[{grantee:'service_role',privilege:'EXECUTE'}]}];
 for(const field of ['body_md5','definition_md5','owner','config','acl'])assert.throws(()=>assertFunctionCatalog(before,[{...before[0],[field]:null}]),/restore complete/);
});

test('later0131 snapshot definitions remain authoritative after historical0125 projection',()=>{
 const literal=effectiveFunctions(root);
 for(const signature of ['apply_post_remainder(uuid,uuid,uuid,uuid[],jsonb,jsonb)','apply_post_remainder(uuid,uuid,uuid,uuid[],jsonb,text)']){
  const final=current.get(signature),later=literal.get(signature);assert.equal(later.file,'0131_leftovers_snapshot.sql');assert.equal(final.file,later.file);assert.equal(final.body,later.body);assert.match(final.body,/leftovers_snapshot/);assert.match(final.body,/name_ja/);
 }
});

test('all18 projected0125 full bodies match approved plans except the two exact0131 overrides and later migrations',()=>{
 const literal=effectiveFunctions(root);
 const base=hiddenNameBaseFunctions(root),plans=[...writerPlan(base),repairCopyPlan(base),savedSerializationPlan(base)],overrides=new Map(leftoversCompositionPlan(root).map(plan=>[plan.signature,plan.after]));
 assert.equal(plans.length,18);assert.equal(overrides.size,2);
 for(const plan of plans){const signature=plan.signature.replace(/^public\./,'');const live=current.get(signature);assert.ok(live,signature);
  // A migration after 0131 that redefines a writer is the approved source from then on. It must still carry the hidden name.
  const later=literal.get(signature),replaced=later.file>'0131_leftovers_snapshot.sql';
  if(replaced)assert.match(later.body,/name_ja/,signature+' must keep the hidden name');
  assert.equal(live.body,replaced?later.body:overrides.get(plan.signature)??plan.after,signature+' full projected SQL body must match approved source');}
 const food=plans.find(plan=>plan.signature.startsWith('public.create_food_post('));assert.ok(food);assert.ok(food.after.includes("$'"),'real SQL replacement metacharacter regression');
});
