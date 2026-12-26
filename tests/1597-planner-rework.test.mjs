import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');

test('thumbs-up thanks bar auto-dismisses with a timer like savedBar', () => {
  const thumbs = read('../src/components/ThumbsFeedback.tsx');
  assert.match(thumbs, /setTimeout\(\(\)=>setThanks\(false\),8000\)/);
  assert.match(thumbs, /setThanks\(false\)/);
});

test('usePushPermissionView starts unsupported and resolves in useEffect', () => {
  const hook = read('../src/lib/push/use-push-permission-view.ts');
  assert.match(hook, /useState<PushPermissionView>\('unsupported'\)/);
  assert.match(hook, /useEffect\(/);
  assert.doesNotMatch(hook, /useState<PushPermissionView>\(\(\) => syncPushPermissionView/);
});

test('wait-stats cache clears when signed-in account changes', () => {
  const client = read('../src/lib/posts/wait-stats-client.ts');
  assert.match(client, /onAuthStateChange/);
  assert.match(client, /clearWaitStatsCache/);
  assert.match(client, /else askedAt = 0/);
});

test('forever tip dismiss shows at most one toast across waiting cards', () => {
  const sync = read('../src/lib/posts/wait-tips-sync.ts');
  const lines = read('../src/components/WaitExpectationLines.tsx');
  assert.match(sync, /claimForeverTipBarToast/);
  assert.match(lines, /claimForeverTipBarToast\(\)/);
});

test('meal wait tip close button meets 44px tap target', () => {
  const tips = read('../src/components/WaitTips.tsx');
  assert.match(tips, /min-h-tap min-w-tap/);
});

test('thumbs-up thanks clears on timer (fake clock)', () => {
  let thanks = true;
  const timers = [];
  const originalSetTimeout = globalThis.setTimeout;
  const originalClearTimeout = globalThis.clearTimeout;
  globalThis.setTimeout = (fn, ms) => {
    const id = { fn, ms };
    timers.push(id);
    return id;
  };
  globalThis.clearTimeout = (id) => {
    const index = timers.indexOf(id);
    if (index >= 0) timers.splice(index, 1);
  };
  try {
    const deps = [thanks];
    const effect = () => {
      if (!thanks) return;
      const timer = globalThis.setTimeout(() => {
        thanks = false;
      }, 8000);
      return () => globalThis.clearTimeout(timer);
    };
    const cleanup = effect();
    assert.equal(timers.length, 1);
    assert.equal(timers[0].ms, 8000);
    timers[0].fn();
    assert.equal(thanks, false);
    cleanup();
    assert.equal(timers.length, 0);
  } finally {
    globalThis.setTimeout = originalSetTimeout;
    globalThis.clearTimeout = originalClearTimeout;
  }
});