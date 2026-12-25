// #1884: tracked docs must not contain a plus-address at a consumer mail domain.
import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';

const CONSUMER_PLUS_ADDRESS =
  /\b[\w.%+-]+\+[\w.%+-]+@(?:gmail\.com|googlemail\.com|yahoo\.com|hotmail\.com|outlook\.com|icloud\.com|me\.com|live\.com)\b/gi;

function trackedFiles() {
  return execFileSync('git', ['ls-files'], {encoding: 'utf8'})
    .split('\n')
    .filter(Boolean)
    .filter((path) => path !== 'tests/docs-no-owner-details.test.mjs');
}

test('tracked files contain no consumer plus-addresses (shape guard for #1884)', () => {
  const hits = [];
  for (const path of trackedFiles()) {
    let text;
    try {
      text = readFileSync(path, 'utf8');
    } catch {
      continue;
    }
    const matches = [...text.matchAll(CONSUMER_PLUS_ADDRESS)];
    for (const match of matches) {
      hits.push({path, match: match[0]});
    }
  }
  assert.deepEqual(hits, [], `consumer plus-addresses found: ${hits.map((h) => h.path).join(', ')}`);
});

test('guard fails when a consumer plus-address line is restored', () => {
  const sample = 'shape: exampleuser+mfa368-20261105-07@gmail.com';
  assert.ok(CONSUMER_PLUS_ADDRESS.test(sample), 'fixture must match the shape rule');
});