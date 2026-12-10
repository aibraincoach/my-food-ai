import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {effectiveFunctions} from './fixtures/sql-functions.mjs';
import {assertFunctionCatalog,recordWriterKeys} from './fixtures/current-function-catalog.mjs';
const root=new URL('../supabase/migrations/',import.meta.url).pathname;
const current=effectiveFunctions(root),old=effectiveFunctions(root,file=>file.endsWith('/0084_structured_comment_messages.sql')?readFileSync(file,'utf8'):'');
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
