import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

test('wait lines do not use Date.now() as a useSyncExternalStore snapshot', () => {
  const src = readFileSync(new URL('../src/components/WaitExpectationLines.tsx', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /=>\s*Date\.now\(\)/);
  assert.match(src, /subscribeNow/);
});

test('clock store keeps one value until the timer notifies listeners', async () => {
  const { subscribeNow, currentNow } = await import('../src/lib/posts/wait-now-client.ts');
  const a = currentNow();
  const b = currentNow();
  assert.equal(a, b);
  let seen = a;
  const off = subscribeNow(() => {
    seen = currentNow();
  });
  assert.equal(currentNow(), seen);
  off();
});