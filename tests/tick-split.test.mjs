import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

test('tick route does not import the worker drain module', () => {
  const source = readFileSync(new URL('../src/app/api/jobs/tick/route.ts', import.meta.url), 'utf8');
  assert.equal(/from\s+["']@\/lib\/worker\/drain["']/.test(source), false);
  assert.match(source, /\/api\/jobs\/drain/);
});

for (const [slot, sends] of [[1, 1], [2, 0], ['error', 0]]) test(`a tick ${slot === 'error' ? 'whose slot cannot be read' : `in slot ${slot}`} starts its drain once and sends ${sends ? '' : 'no '}group notifications`, async () => {
  const afters = [], order = [], exports = {};
  const code = ts.transpileModule(readFileSync(new URL('../src/app/api/jobs/tick/route.ts', import.meta.url), 'utf8'), {compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022}}).outputText;
  const deps = {
    '@/lib/cancellation': {abortSignals: {timeout: () => new AbortController().signal}}, '@/i18n/machine-messages': {machineMessage: code => code},
    'node:crypto': {randomUUID: () => 'holder'}, 'next/server': {NextResponse: {json: Response.json}, after: fn => afters.push(fn)},
    '@/lib/supabase/admin': {createAdminClient: () => ({})}, '@/lib/queue/tick': {queueTick: async () => ({queued: 1, running: 0, traffic: 'low', started: true})},
    '@/lib/queue/lease': {LEASE_TTL_SECONDS: 60, activeLeaseSlot: async (_admin, holder) => { assert.equal(holder, 'holder'); order.push('slot'); if (slot === 'error') throw Error('down'); return slot; }},
    '@/lib/meal-groups/notify': {deliverDueGroupNotifications: async () => { order.push('notify'); return 0; }}, '@/lib/fdc/outage': {maintainFdcOutage: async () => ({})},
  };
  vm.runInNewContext(code, {exports, URL, Date, console: {info() {}, error() {}}, fetch: async () => { order.push('drain'); return Response.json({}); }, require(name) { if (!deps[name]) throw Error(name); return deps[name]; }});
  assert.equal((await exports.GET(new Request('http://127.0.0.1/api/jobs/tick'))).status, 200);
  for (const run of afters) await run();
  assert.equal(order[0], 'slot', 'a short drain gives its slot up, so the slot is read first');
  assert.equal(order.filter(step => step === 'drain').length, 1);
  assert.equal(order.filter(step => step === 'notify').length, sends);
});
