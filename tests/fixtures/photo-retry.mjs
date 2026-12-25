import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

// Loads the real shared photo-retry hook (#1848) with a test harness's React
// hooks mock, so component tests exercise the same retry rules as the app.
export function loadPhotoRetry(hooks, timers = {}) {
  const exports = {};
  const code = ts.transpileModule(readFileSync(new URL('../../src/lib/media/photo-retry.ts', import.meta.url), 'utf8'),
    {compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022}}).outputText;
  vm.runInNewContext(code, {
    exports,
    setTimeout: timers.setTimeout ?? setTimeout,
    clearTimeout: timers.clearTimeout ?? clearTimeout,
    require(name) {
      if (name === 'react') return {useState: hooks.useState, useEffect: hooks.useEffect, useCallback: hooks.useCallback ?? (fn => fn)};
      throw Error('Unexpected dependency ' + name);
    },
  });
  return exports.usePhotoRetry;
}

// A small React-hooks harness for testing the hook itself: slots persist across
// renders, effects run when their deps change, and timers are manual.
export function hookHarness() {
  const slots = [];
  const effects = [];
  const timers = new Map();
  let cursor = 0, nextTimer = 0;
  const hooks = {
    useState(initial) {
      const i = cursor++;
      if (!(i in slots)) slots[i] = typeof initial === 'function' ? initial() : initial;
      return [slots[i], value => { slots[i] = typeof value === 'function' ? value(slots[i]) : value; }];
    },
    useEffect(run, deps) {
      const i = cursor++, old = slots[i];
      if (!old || !deps || deps.some((value, index) => !Object.is(value, old.deps?.[index]))) {
        old?.cleanup?.();
        slots[i] = {deps, cleanup: undefined};
        effects.push(() => { slots[i].cleanup = run(); });
      }
    },
    useCallback(fn) { return fn; },
  };
  const usePhotoRetry = loadPhotoRetry(hooks, {
    setTimeout(fn, ms) { const id = ++nextTimer; timers.set(id, {fn, ms}); return id; },
    clearTimeout(id) { timers.delete(id); },
  });
  return {
    render(src) {
      cursor = 0;
      // Harness simulates a render pass; not a React component.
      // eslint-disable-next-line react-hooks/rules-of-hooks
      const value = usePhotoRetry(src);
      while (effects.length) effects.shift()();
      return value;
    },
    // Fire the single pending timer (asserting its delay when given).
    fire(expectedMs) {
      const entries = [...timers.entries()];
      if (entries.length !== 1) throw Error('expected one pending timer, got ' + entries.length);
      const [id, timer] = entries[0];
      if (expectedMs !== undefined) { if (timer.ms !== expectedMs) throw Error('timer delay ' + timer.ms + ' != ' + expectedMs); }
      timers.delete(id);
      timer.fn();
    },
    pending() { return timers.size; },
    delays() { return [...timers.values()].map(timer => timer.ms); },
  };
}
