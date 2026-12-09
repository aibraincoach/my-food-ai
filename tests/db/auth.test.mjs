import assert from 'node:assert/strict';
import test from 'node:test';
import {execFileSync} from 'node:child_process';
import { user, checked } from './helpers.mjs';
test('ordinary account signs in and reads its profile', async () => {
  const account = await user();
  try {
    assert.ok(account.session?.access_token);
    const profile = checked(await account.client.from('profiles').select('id,role').eq('id',account.user.id).single());
    assert.equal(profile.id, account.user.id);
    assert.equal(profile.role, 'user');
  } finally { await account.client.auth.signOut({scope:'local'}); }
});
test('fresh disposable database preserves Unicode character boundaries',()=>{
 const database=process.env.TEST_SQL_DATABASE_URL;
 assert.equal(process.env.MFA_TEST_DISPOSABLE,'1');
 assert.ok(['localhost','127.0.0.1','[::1]'].includes(new URL(database).hostname));
 const result=JSON.parse(execFileSync('psql',['-XqAt','--dbname',database,'-v','ON_ERROR_STOP=1'],{input:`select jsonb_build_object('encoding',pg_encoding_to_char(encoding),'characters',length('🍣'),'bytes',octet_length('🍣')) from pg_database where datname=current_database();`,encoding:'utf8',timeout:5000}));
 assert.equal(result.encoding,'UTF8');assert.equal(result.characters,1);assert.equal(result.bytes,4);
});
