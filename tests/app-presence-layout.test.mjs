import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const read = rel => readFileSync(new URL(rel, import.meta.url), 'utf8');

test('layout sources mount AppPresenceBeacon only from root (structural)', () => {
  const root = read('../src/app/layout.tsx');
  const tabs = read('../src/app/(tabs)/layout.tsx');
  const post = read('../src/app/posts/[id]/page.tsx');
  assert.match(root, /SignedInAppPresenceBeacon/);
  assert.doesNotMatch(tabs, /AppPresenceBeacon/);
  assert.doesNotMatch(post, /AppPresenceBeacon/);
});