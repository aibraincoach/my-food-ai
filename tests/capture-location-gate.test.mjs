import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

test('capture does not read geolocation before Save location is turned on', () => {
  const source = fs.readFileSync('src/components/CaptureSheet.tsx', 'utf8');
  assert.doesNotMatch(source, /if\s*\(\s*!resumed\s*&&\s*!forPost\s*\)\s*void\s+requestLocation/);
  assert.match(source, /location_finding/);
  assert.match(source, /setLocationFinding\(true\)/);
});

test('location toggle ignores stale requestLocation callbacks', () => {
  const source = fs.readFileSync('src/components/CaptureSheet.tsx', 'utf8');
  assert.match(source, /locationReqRef/);
  assert.match(source, /req!==locationReqRef\.current/);
});