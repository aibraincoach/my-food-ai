import test from 'node:test';
import assert from 'node:assert/strict';
import {provisionBlankPhotoDatabase} from '../scripts/lib/test-blank-database.mjs';

test('blank DB provisioning refuses missing disposable authority and non-owned destinations',()=>{
 assert.throws(()=>provisionBlankPhotoDatabase({TEST_SQL_DATABASE_URL:'postgres://postgres@127.0.0.1/postgres'}),/marker/);
 assert.throws(()=>provisionBlankPhotoDatabase({MFA_TEST_DISPOSABLE:'1',TEST_SQL_DATABASE_URL:'postgres://postgres@example.invalid/postgres'}),/loopback/);
 assert.throws(()=>provisionBlankPhotoDatabase({MFA_TEST_DISPOSABLE:'1',TEST_SQL_DATABASE_URL:'postgres://postgres@127.0.0.1/owner_database'}),/loopback/);
});
