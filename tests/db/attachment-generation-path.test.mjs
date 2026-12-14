// #1486 step 1 guard (planner 12-14 04:14Z): after every migration, an attached
// photo's target path carries its stage generation, <user>/<post>/photos/<generation>/<pos>.jpg,
// so no path is ever written twice. A later migration that redefines
// prepare_post_photo_attachment from an older body (e.g. #1743's 0144, built on
// 0068) would silently revert that; this test fails instead.
import test from 'node:test';import assert from 'node:assert/strict';import {spawnSync} from 'node:child_process';
const db=process.env.TEST_SQL_DATABASE_URL;
const sql=input=>spawnSync('psql',['-XqAt','--dbname',db,'-v','ON_ERROR_STOP=1'],{input:"begin;set local statement_timeout='20s';"+input+'rollback;',encoding:'utf8',timeout:30000});
const ok=r=>{assert.ifError(r.error);assert.equal(r.status,0,r.stderr);return r.stdout.trim();};

test('the live prepare_post_photo_attachment writes a generation-versioned target path',()=>{
  const body=ok(sql(`select string_agg(pg_get_functiondef(p.oid),E'\\n---\\n') from pg_proc p
    where p.pronamespace='public'::regnamespace and p.proname='prepare_post_photo_attachment';`));
  assert.ok(body,'prepare_post_photo_attachment exists');
  assert.equal(ok(sql(`select count(*) from pg_proc where pronamespace='public'::regnamespace and proname='prepare_post_photo_attachment';`)),'1','one definition, no stale overload');
  assert.match(body,/'\/photos\/'\s*\|\|\s*split_part\(p_stage_path,\s*'\/',\s*2\)\s*\|\|\s*'\/'\s*\|\|\s*pos::text\s*\|\|\s*'\.jpg'/,
    'target_path must be <user>/<post>/photos/<generation>/<pos>.jpg');
  assert.doesNotMatch(body,/p_post_id::text\s*\|\|\s*'\/'\s*\|\|\s*pos::text\s*\|\|\s*'\.jpg'/,'the unversioned <user>/<post>/<pos>.jpg target is back');
});
