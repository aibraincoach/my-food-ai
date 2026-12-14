import test from 'node:test';
import assert from 'node:assert/strict';
import {expiredBackupKeys} from '../../scripts/lib/db-backup-retention.mjs';

const key = (day, suffix='a') => 'db-backups/2026-12-'+String(day).padStart(2,'0')+'-'+suffix.repeat(32)+'.tar.age';

test('keep 14 distinct nights, prefer the verified upload and leave non-backups and future dates alone', () => {
  const verified = key(15, 'b');
  const old = Array.from({length: 15}, (_, index) => key(index+1));
  const keys = [...old, key(14,'b'), verified, key(16), 'db-backups/other', key(1).replace('db-backups/', 'photos/')];
  assert.deepEqual(expiredBackupKeys(keys, verified).sort(), [key(1), key(14), key(15)].sort());
  assert.throws(() => expiredBackupKeys(old, verified), /not listed/);
});
