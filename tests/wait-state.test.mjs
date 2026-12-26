import test from 'node:test';
import assert from 'node:assert/strict';
import { FDC_OUTAGE_WAITING, FDC_RATE_LIMITED } from '../src/lib/posts/fdc-wait.ts';
import { waitStateLines } from '../src/lib/posts/wait-state.ts';

const stats = { kind: 'photo', count: 25, medianMs: 60_000, p90Ms: 180_000 };

test('wait state hides timing on outage, busy, or waiting for an answer', () => {
  assert.equal(waitStateLines({ status: 'processing', mealKind: 'photo', push: 'on', failReason: FDC_OUTAGE_WAITING }).waitCopy.show, false);
  assert.equal(waitStateLines({ status: 'processing', mealKind: 'photo', push: 'on', failReason: FDC_RATE_LIMITED, waitStats: stats }).waitCopy.show, false);
  assert.equal(waitStateLines({ status: 'needs_input', mealKind: 'photo', push: 'on', waitStats: stats, waitingOnAnswer: true }).waitCopy.show, false);
});

test('wait state shows leave lines by push permission and taking longer after p90', () => {
  assert.equal(waitStateLines({ status: 'processing', mealKind: 'photo', push: 'on', waitStats: stats }).leaveLine, 'leaveNotifyOn');
  assert.equal(waitStateLines({ status: 'processing', mealKind: 'photo', push: 'prompt', waitStats: stats }).leaveLine, 'leaveNotifyPrompt');
  assert.equal(waitStateLines({ status: 'processing', mealKind: 'photo', push: 'denied', waitStats: stats }).leaveLine, 'leaveNotifyBlocked');
  const longer = waitStateLines({ status: 'processing', mealKind: 'photo', push: 'on', waitStats: stats, waitedMs: 200_000 });
  assert.equal(longer.takingLonger, true);
  assert.equal(longer.waitCopy.show, false);
  assert.equal(waitStateLines({ status: 'processing', mealKind: 'photo', push: 'prompt', waitStats: stats, waitedMs: 200_000 }).leaveLine, 'longerNotifyOffer');
  assert.equal(longer.leaveLine, 'longerNotifyOn', 'the way to leave stays after the usual time');
  assert.equal(waitStateLines({ status: 'processing', mealKind: 'photo', push: 'denied', waitStats: stats, waitedMs: 200_000 }).leaveLine, 'longerNotifyOff');
  assert.equal(waitStateLines({ status: 'processing', mealKind: 'photo', push: 'on', failReason: FDC_OUTAGE_WAITING }).workingOut, true, 'the first line is the same in every state');
  assert.equal(waitStateLines({ status: 'processing', mealKind: 'photo', push: 'prompt', waitStats: stats }).showTurnOn, true);
});

test('a browser that refuses notifications is told so, and is never offered them', () => {
  const seen = push => { const { leaveLine, showTurnOn } = waitStateLines({ status: 'processing', mealKind: 'photo', push }); return [leaveLine, showTurnOn]; };
  assert.deepEqual(seen('denied'), ['leaveNotifyBlocked', false]);
  assert.deepEqual(seen('unsupported'), ['leaveNotifyBlocked', false]);
  assert.deepEqual(seen('prompt'), ['leaveNotifyPrompt', true]);
  assert.deepEqual(seen('on'), ['leaveNotifyOn', false]);
});
