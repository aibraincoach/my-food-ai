// #1746 (Perplexity bc488b14): the SQL that turns a staged photo into a meal
// photo accepts exactly the UUID shape the TypeScript path checks accept, so a
// path SQL lets through can never fail cleanup later.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
test('prepare_post_photo_attachment checks the stage generation as a strict lowercase UUID',()=>{
  const sql=readFileSync('supabase/migrations/0137a_r2_versioned_uploads.sql','utf8');
  const m=sql.match(/p_stage_path !~ \('\^'\|\|p_user_id::text\|\|'\/(.+?)\/0\[\.\]jpg\$'\)/);
  assert.ok(m,'stage path check present');
  const shape=new RegExp('^'+m[1]+'$');
  assert.ok(shape.test('0b6a3c2e-1d4f-4a5b-9c8d-7e6f5a4b3c2d'));
  for(const bad of ['0b6a3c2e1d4f-4a5b-9c8d-7e6f5a4b3c2d-','------------------------------------','0B6A3C2E-1D4F-4A5B-9C8D-7E6F5A4B3C2D','0b6a3c2e-1d4f-4a5b-9c8d-7e6f5a4b3c2'])
    assert.equal(shape.test(bad),false,bad);
});
