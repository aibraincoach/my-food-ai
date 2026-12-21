import test from 'node:test';
import assert from 'node:assert/strict';
import {isAppOpenForNotify} from '../src/lib/meal-groups/app-presence.ts';

test('group notify skips when app was open within the heartbeat window',()=>{
 const now=Date.parse('2026-12-21T12:00:00Z');
 assert.equal(isAppOpenForNotify('2026-12-21T11:59:30Z',now,90_000),true);
 assert.equal(isAppOpenForNotify('2026-12-21T11:58:00Z',now,90_000),false);
 assert.equal(isAppOpenForNotify(null,now,90_000),false);
});