import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

test('shared push environment gates unsupported ordinary tabs (#1597 A3)', () => {
  const env = readFileSync(new URL('../src/lib/push/environment.ts', import.meta.url), 'utf8');
  assert.match(env, /pushClientInstalled/);
  assert.match(env, /pushClientCapable/);
  assert.match(env, /syncPushPermissionView/);
  const hook = readFileSync(new URL('../src/lib/push/use-push-permission-view.ts', import.meta.url), 'utf8');
  assert.match(hook, /syncPushPermissionView/);
  assert.match(hook, /MEAL_PUSH_REGISTRATION_CHANGED/);
  assert.doesNotMatch(hook, /post-feedback/);
  const prompt = readFileSync(new URL('../src/components/PushPrompt.tsx', import.meta.url), 'utf8');
  assert.match(prompt, /pushClientCapable/);
  assert.match(prompt, /pushClientInstalled/);
  assert.match(prompt, /notifyRegistrationChanged/);
});