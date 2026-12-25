import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

test('wait card prints working-out before usual-time copy (#1597 A6)', () => {
  const src = readFileSync(new URL('../src/components/WaitExpectationLines.tsx', import.meta.url), 'utf8');
  const working = src.indexOf("lines.workingOut");
  const timing = src.indexOf('lines.waitCopy.show');
  assert.ok(working >= 0 && timing >= 0 && working < timing);
});