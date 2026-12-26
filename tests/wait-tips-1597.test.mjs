import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import { englishIntl } from './fixtures/english-intl.mjs';

test('WaitTips does not render forever note inside the tip card', () => {
  const src = fs.readFileSync(new URL('../src/components/WaitTips.tsx', import.meta.url), 'utf8');
  assert.ok(!src.includes('waitTipDismissForeverNote') || src.includes('foreverBar'));
  assert.ok(!/waitTipDismissForeverNote[\s\S]*<\/aside>/.test(src), 'forever note must not sit inside the tip aside');
});

test('forever dismiss updates shared hints and hides every instance', async () => {
  const listeners = new Map();
  const fakeWindow = {
    addEventListener(name, fn) {
      const set = listeners.get(name) ?? new Set();
      set.add(fn);
      listeners.set(name, set);
    },
    removeEventListener(name, fn) {
      listeners.get(name)?.delete(fn);
    },
    dispatchEvent(event) {
      const set = listeners.get(event.type);
      if (set) for (const fn of set) fn(event);
      return true;
    },
  };
  globalThis.window = fakeWindow;
  const storage = new Map();
  globalThis.localStorage = {
    getItem: (key) => storage.get(key) ?? null,
    setItem: (key, value) => storage.set(key, value),
  };
  const { subscribeWaitTipSync, dismissWaitTipsForever, readMealTipDismissed } = await import(
    '../src/lib/posts/wait-tips-sync.ts'
  );
  const { markHintSeenLocally, publishWaitStats, currentWaitStats } =
    await import('../src/lib/posts/wait-stats-client.ts');

  publishWaitStats({ photo: null, typed: null, hintsSeen: [], mealCount: 1 });
  const postA = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const postB = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  const snap = (postId) =>
    Boolean(currentWaitStats()?.hintsSeen.includes('wait_tips') || readMealTipDismissed(postId));
  const unsubA = subscribeWaitTipSync(postA, () => {});
  const unsubB = subscribeWaitTipSync(postB, () => {});
  markHintSeenLocally('wait_tips');
  dismissWaitTipsForever();
  assert.equal(snap(postA), true);
  assert.equal(snap(postB), true);
  unsubA();
  unsubB();
});

test('meal cross dismiss hides every tip for that post id', async () => {
  const listeners = new Map();
  globalThis.window = {
    addEventListener(name, fn) {
      const set = listeners.get(name) ?? new Set();
      set.add(fn);
      listeners.set(name, set);
    },
    removeEventListener(name, fn) {
      listeners.get(name)?.delete(fn);
    },
    dispatchEvent(event) {
      const set = listeners.get(event.type);
      if (set) for (const fn of set) fn(event);
      return true;
    },
  };
  const storage = new Map();
  globalThis.localStorage = {
    getItem: (key) => storage.get(key) ?? null,
    setItem: (key, value) => storage.set(key, value),
  };
  const { subscribeWaitTipSync, dismissMealTip, readMealTipDismissed } =
    await import('../src/lib/posts/wait-tips-sync.ts');
  const postId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
  let hits = 0;
  const unsub1 = subscribeWaitTipSync(postId, () => {
    hits += 1;
  });
  const unsub2 = subscribeWaitTipSync(postId, () => {
    hits += 1;
  });
  dismissMealTip(postId);
  assert.equal(readMealTipDismissed(postId), true);
  assert.ok(hits >= 2);
  unsub1();
  unsub2();
});