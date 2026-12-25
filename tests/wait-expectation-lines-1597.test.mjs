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
  const off = subscribeNow(() => {});
  try {
    const first = currentNow();
    const started = Date.now();
    while (Date.now() - started < 5) { /* let the real clock move on */ }
    assert.equal(currentNow(), first, 'the time stands still between two ticks');
  } finally {
    off(); // a timer left running would keep this file from ending
  }
});
