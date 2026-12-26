import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

test('EstimateFeedbackRow thumbs press in bundled fixture (#1597 D2)', { timeout: 120_000 }, () => {
  if (process.env.MFA_TEST_DISPOSABLE !== '1') return;
  const out = mkdtempSync(join(tmpdir(), 'estfb-'));
  execFileSync(process.execPath, ['tests/browser/estimate-feedback-buttons.mjs'], {
    cwd: new URL('..', import.meta.url).pathname,
    env: { ...process.env, WAIT1597_OUT: out, MFA_TEST_DISPOSABLE: '1' },
    stdio: 'pipe',
  });
  assert.ok(true);
});