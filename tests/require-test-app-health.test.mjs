import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('../scripts/lib/require-test-app-health.mjs', import.meta.url));
const repoRoot = fileURLToPath(new URL('..', import.meta.url));

test('health gate refuses tests when the app never answers', () => {
  const result = spawnSync(
    process.execPath,
    [script],
    {
      env: {
        ...process.env,
        APP_URL: 'http://127.0.0.1:9',
        TEST_APP_HEALTH_WAIT_SEC: '2',
        TEST_APP_HEALTH_INTERVAL_MS: '200',
      },
      encoding: 'utf8',
      timeout: 15000,
    },
  );
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /Refusing to run tests/);
});

test('npm test invokes the health gate before other work', () => {
  const source = spawnSync(process.execPath, ['-e', "console.log(require('node:fs').readFileSync('scripts/test.mjs','utf8'))"], {
    cwd: repoRoot,
    encoding: 'utf8',
  }).stdout;
  const gate = source.indexOf("spawnSync(process.execPath,['scripts/lib/require-test-app-health.mjs']");
  const messages = source.indexOf("spawnSync(process.execPath,['scripts/check-i18n.mjs']");
  assert.ok(gate >= 0 && messages >= 0 && gate < messages);
});