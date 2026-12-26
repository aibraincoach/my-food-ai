// node --import tsx --test tests/fdc-outage.test.mjs
// USDA FoodData Central outage (2026-12-20): generic 400 is a provider outage;
// meals wait with bounded requeues, no fallback, and a distinct unavailable copy.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import vm from 'node:vm';
import ts from 'typescript';
import { readFileSync } from 'node:fs';
import { searchFoods, getFoodById, FdcUnavailable, FdcRateLimited, FDC_SEARCH_CACHE_KIND } from '../src/lib/fdc/client.ts';
import { lookupBarcode } from '../src/lib/fdc/barcode.ts';
import { drainOnce, FDC_REQUEUE_DELAYS_MIN, FDC_OUTAGE_WINDOW_MS } from '../src/lib/worker/drain.ts';
import { maintainFdcOutage, noteFdcOutageStart, probeFdcAvailability, FDC_OUTAGE_SINCE } from '../src/lib/fdc/outage.ts';
import { failureMessageKey } from '../src/lib/worker/failure-message.ts';
import { ApiError } from '../src/lib/worker/errors.ts';

const messages = Object.fromEntries(['en', 'ja'].map(locale => [locale, JSON.parse(readFileSync(new URL('../messages/' + locale + '.json', import.meta.url), 'utf8'))]));
const GATEWAY_400 = JSON.stringify({ error: 'Bad Request', message: 'Invalid request. Please try again.' });

async function fakeFdc(handler, run) {
  const app = createServer((req, res) => { req.resume(); handler(req, res); });
  app.listen(0, '127.0.0.1');
  await once(app, 'listening');
  const base = `http://127.0.0.1:${app.address().port}`;
  const original = globalThis.fetch;
  globalThis.fetch = (input, init) => {
    const url = new URL(typeof input === 'string' ? input : input.url);
    if (url.hostname === 'api.nal.usda.gov') return original(base + url.pathname + url.search, init);
    return original(input, init);
  };
  try { await run(base); } finally {
    globalThis.fetch = original;
    app.closeAllConnections();
    await new Promise(resolve => app.close(resolve));
  }
}

function cacheAdmin() {
  const cache = new Map(); const writes = [];
  return {
    cache, writes,
    from() {
      let key;
      const q = {
        select() { return q; }, eq(_k, value) { key = value; return q; },
        async maybeSingle() { return { data: cache.has(key) ? { fetched_at: new Date().toISOString(), response: cache.get(key) } : null, error: null }; },
        async upsert(row) { writes.push(row); cache.set(row.query, row.response); return { error: null }; },
      };
      return q;
    },
  };
}

function fakeWorkerDb(job,{updateResult={data:{id:'job-1'},error:null},updateError=null,requeueError=null,currentPayload=undefined,readError=null,readMissing=false}={}) {
  const calls = []; const updates = [];
  return {
    calls, updates,
    rpc: (name, args) => {
      if (name === 'anonymous_model_identity') return { abortSignal: async () => ({ data: false, error: null }) };
      calls.push({ name, args });
      if (name === 'claim_owned_job') return Promise.resolve({ data: job, error: null });
      if (name === 'requeue_rate_limited_job' && requeueError) return Promise.resolve({ data: null, error: requeueError, status: 503 });
      return Promise.resolve({ data: null, error: null });
    },
    from: table => {
      if (table !== 'jobs') throw Error('Unexpected table ' + table);
      return {
        update: patch => { const filters = []; const chain = { eq: (column, value) => { filters.push([column, value]); return chain; }, select: () => chain, maybeSingle: async () => { updates.push({ patch, filters }); return updateError ? { data: null, error: updateError } : updateResult; } }; return chain; },
        select: () => { const chain = { eq: () => chain, maybeSingle: async () => readError ? { data: null, error: readError } : { data: readMissing ? null : { payload: currentPayload === undefined ? job.payload : currentPayload }, error: null } }; return chain; },
      };
    },
  };
}

test('the gateway 400 on search or food detail is FdcUnavailable, not a bad query', async () => {
  const old = process.env.FDC_API_KEY; process.env.FDC_API_KEY = 'fixture-key';
  try {
    let paths = [];
    await fakeFdc((req, res) => { paths.push(new URL(req.url, 'http://127.0.0.1').pathname); res.writeHead(400, { 'content-type': 'application/json' }); res.end(GATEWAY_400); }, async () => {
      const admin = cacheAdmin();
      await assert.rejects(() => searchFoods(admin, 'banana bread'), error => error instanceof FdcUnavailable);
      await assert.rejects(() => getFoodById(admin, 12345), error => error instanceof FdcUnavailable);
      assert.ok(paths.some(p => p === '/fdc/v1/foods/search'));
      assert.ok(paths.some(p => p === '/fdc/v1/food/12345'));
      assert.equal(admin.writes.length, 0, 'an outage writes nothing to fdc_cache');
      assert.equal(admin.cache.size, 0);
    });
  } finally { if (old === undefined) delete process.env.FDC_API_KEY; else process.env.FDC_API_KEY = old; }
});

test('the gateway message under the error key is also FdcUnavailable', async () => {
  const old = process.env.FDC_API_KEY; process.env.FDC_API_KEY = 'fixture-key';
  try {
    const body = JSON.stringify({ error: 'Invalid request. Please try again.' });
    await fakeFdc((req, res) => { res.writeHead(400, { 'content-type': 'application/json' }); res.end(body); }, async () => {
      const admin = cacheAdmin();
      await assert.rejects(() => searchFoods(admin, 'banana bread'), error => error instanceof FdcUnavailable);
      assert.equal(admin.writes.length, 0);
    });
  } finally { if (old === undefined) delete process.env.FDC_API_KEY; else process.env.FDC_API_KEY = old; }
});

test('a bare Bad Request without the gateway message stays final', async () => {
  const old = process.env.FDC_API_KEY; process.env.FDC_API_KEY = 'fixture-key';
  try {
    await fakeFdc((req, res) => { res.writeHead(400, { 'content-type': 'application/json' }); res.end(JSON.stringify({ error: 'Bad Request' })); }, async () => {
      const admin = cacheAdmin();
      await assert.rejects(() => searchFoods(admin, 'banana bread'), error => error instanceof ApiError && !(error instanceof FdcUnavailable) && error.status === 400);
      assert.equal(admin.writes.length, 0);
    });
  } finally { if (old === undefined) delete process.env.FDC_API_KEY; else process.env.FDC_API_KEY = old; }
});

test('a genuine validation 400 still fails final as today', async () => {
  const old = process.env.FDC_API_KEY; process.env.FDC_API_KEY = 'fixture-key';
  try {
    const validation = JSON.stringify({ error: 'Bad Request', message: 'query must not be blank', field: 'query' });
    await fakeFdc((req, res) => { res.writeHead(400, { 'content-type': 'application/json' }); res.end(validation); }, async () => {
      const admin = cacheAdmin();
      await assert.rejects(() => searchFoods(admin, 'banana bread'), error => error instanceof ApiError && !(error instanceof FdcUnavailable) && error.status === 400);
      await assert.rejects(() => getFoodById(admin, 12345), error => error instanceof ApiError && !(error instanceof FdcUnavailable) && error.status === 400);
      assert.equal(admin.writes.length, 0);
    });
  } finally { if (old === undefined) delete process.env.FDC_API_KEY; else process.env.FDC_API_KEY = old; }
});

test('after the fake endpoint recovers the next search selects USDA and caches it', async () => {
  const old = process.env.FDC_API_KEY; process.env.FDC_API_KEY = 'fixture-key';
  try {
    let down = true;
    const food = { fdcId: 17, description: 'Bread, banana', dataType: 'Survey (FNDDS)', foodNutrients: [] };
    await fakeFdc((req, res) => {
      if (down) { res.writeHead(400, { 'content-type': 'application/json' }); res.end(GATEWAY_400); return; }
      res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ foods: [food] }));
    }, async () => {
      const admin = cacheAdmin();
      await assert.rejects(() => searchFoods(admin, 'banana bread'), FdcUnavailable);
      assert.equal(admin.writes.length, 0);
      down = false;
      const foods = await searchFoods(admin, 'banana bread');
      assert.equal(foods[0].fdcId, 17);
      assert.equal(admin.writes.length, 1);
      assert.equal(admin.writes[0].query, `${FDC_SEARCH_CACHE_KIND}:banana bread`);
    });
  } finally { if (old === undefined) delete process.env.FDC_API_KEY; else process.env.FDC_API_KEY = old; }
});

test('an outage waits up to 7 days from the first failure with waits growing to 60 minutes, then fails unavailable', async () => {
  assert.equal(FDC_OUTAGE_WINDOW_MS, 7 * 24 * 60 * 60 * 1000, '7-day outage window');
  assert.deepEqual([...FDC_REQUEUE_DELAYS_MIN], [2, 5, 15, 30, 60, 60]);
  const delays = [2, 5, 15, 30, 60, 60, 60, 60];
  for (const [requeues, minutes] of delays.entries()) {
    const first = new Date(Date.now() - requeues * 60_000).toISOString();
    const job = { id: 'job-1', post_id: 'post-1', kind: 'analyze', payload: requeues ? { fdc_outage_requeues: requeues, fdc_first_at: first } : {}, attempts: 1 };
    const db = fakeWorkerDb(job);
    const before = Date.now();
    const result = await drainOnce(db, { analyze: async () => { throw new FdcUnavailable(); } });
    assert.deepEqual(result, { processed: 1, failed: false });
    const patch = db.updates[0].patch.payload;
    assert.equal(patch.fdc_outage_requeues, requeues + 1);
    assert.equal(patch.fdc_requeues, 0, 'outage retries do not consume the 429 cap');
    assert.ok(Number.isFinite(Date.parse(patch.fdc_first_at)), 'first failure time is stored');
    if (requeues) assert.equal(patch.fdc_first_at, first, 'the first failure time is preserved');
    const requeue = db.calls.find(call => call.name === 'requeue_rate_limited_job');
    assert.ok(requeue, 'requeued, not failed');
    assert.equal(requeue.args.p_message, 'fdc: unavailable');
    const wait = Date.parse(requeue.args.p_retry_at) - before;
    assert.ok(wait >= minutes * 60_000 - 50 && wait <= minutes * 60_000 + 5_000, `requeue ${requeues + 1}: ${wait} ms`);
    assert.equal(db.calls.some(call => call.name === 'fail_job'), false);
    assert.equal(db.calls.filter(call => call.name === 'note_fdc_outage_start').length, 1);
  }
  // The first failure time starts now when the payload has none.
  const firstDb = fakeWorkerDb({ id: 'job-1', post_id: 'post-1', kind: 'analyze', payload: {}, attempts: 1 });
  const t0 = Date.now();
  await drainOnce(firstDb, { analyze: async () => { throw new FdcUnavailable(); } });
  const stored = Date.parse(firstDb.updates[0].patch.payload.fdc_first_at);
  assert.ok(stored >= t0 && stored <= Date.now());
  // Just before 7 days it still waits, well past the old 6-try cap.
  const almost = fakeWorkerDb({ id: 'job-1', post_id: 'post-1', kind: 'analyze', payload: { fdc_outage_requeues: 40, fdc_first_at: new Date(Date.now() - FDC_OUTAGE_WINDOW_MS + 60_000).toISOString() }, attempts: 1 });
  assert.deepEqual(await drainOnce(almost, { analyze: async () => { throw new FdcUnavailable(); } }), { processed: 1, failed: false });
  assert.equal(almost.calls.some(call => call.name === 'requeue_rate_limited_job'), true);
  // At 7 days from the first failure it fails with fdc: unavailable.
  const capped = fakeWorkerDb({ id: 'job-1', post_id: 'post-1', kind: 'analyze', payload: { fdc_outage_requeues: 41, fdc_first_at: new Date(Date.now() - FDC_OUTAGE_WINDOW_MS).toISOString() }, attempts: 1 });
  const result = await drainOnce(capped, { analyze: async () => { throw new FdcUnavailable(); } });
  assert.deepEqual(result, { processed: 1, failed: true });
  const failed = capped.calls.find(call => call.name === 'fail_job');
  assert.equal(failed.args.p_message, 'fdc: unavailable');
  assert.equal(failed.args.p_retriable, false);
  assert.equal(capped.calls.some(call => call.name === 'requeue_rate_limited_job'), false);
});

test('a 429 rate limit keeps Retry-After and uses the same cap with the busy copy', async () => {
  const first = fakeWorkerDb({ id: 'job-2', post_id: 'post-2', kind: 'analyze', payload: {}, attempts: 1 });
  const limited = new FdcRateLimited(120);
  const before = Date.now();
  assert.deepEqual(await drainOnce(first, { analyze: async () => { throw limited; } }), { processed: 1, failed: false });
  const firstRetry = Date.parse(first.calls.find(call => call.name === 'requeue_rate_limited_job').args.p_retry_at);
  assert.ok(firstRetry >= limited.retryAt && firstRetry <= before + 2 * 60_000 + 5_000, 'never before Retry-After, at least the schedule slot');
  assert.deepEqual(first.updates[0].patch, { payload: { fdc_requeues: 1 } });
  // A longer Retry-After is respected over the schedule slot.
  const longDb = fakeWorkerDb({ id: 'job-2', post_id: 'post-2', kind: 'analyze', payload: {}, attempts: 1 });
  const longLimited = new FdcRateLimited(900);
  await drainOnce(longDb, { analyze: async () => { throw longLimited; } });
  assert.equal(longDb.calls.find(call => call.name === 'requeue_rate_limited_job').args.p_retry_at, new Date(longLimited.retryAt).toISOString());
  const capped = fakeWorkerDb({ id: 'job-2', post_id: 'post-2', kind: 'analyze', payload: { fdc_requeues: 6 }, attempts: 1 });
  assert.deepEqual(await drainOnce(capped, { analyze: async () => { throw new FdcRateLimited(120); } }), { processed: 1, failed: true });
  const failed = capped.calls.find(call => call.name === 'fail_job');
  assert.equal(failed.args.p_message, limited.message);
  assert.equal(failed.args.p_retriable, false);
  assert.equal(failureMessageKey(failed.args.p_message), 'failureDatabaseBusy');
});

test('a real 429 after many outage retries still gets the full 6-requeue rate-limit cap', async () => {
  const job = { id: 'job-5', post_id: 'post-5', kind: 'analyze', payload: { fdc_outage_requeues: 12, fdc_first_at: new Date(Date.now() - 10 * 3600_000).toISOString() }, attempts: 1 };
  const db = fakeWorkerDb(job);
  const before = Date.now();
  assert.deepEqual(await drainOnce(db, { analyze: async () => { throw new FdcRateLimited(120); } }), { processed: 1, failed: false });
  const patch = db.updates[0].patch.payload;
  assert.equal(patch.fdc_requeues, 1, 'the 429 counter starts from zero after an outage');
  assert.equal(patch.fdc_outage_requeues, 12, 'the outage counter is untouched');
  const requeue = db.calls.find(call => call.name === 'requeue_rate_limited_job');
  assert.ok(requeue, 'not failed on the first 429 after the outage');
  const wait = Date.parse(requeue.args.p_retry_at) - before;
  assert.ok(wait >= 120_000 - 50 && wait <= 120_000 + 5_000, 'the 429 schedule applies: ' + wait);
  // Legacy payloads that counted outage retries in fdc_requeues are reset too.
  const legacy = fakeWorkerDb({ id: 'job-5', post_id: 'post-5', kind: 'analyze', payload: { fdc_requeues: 5 }, attempts: 1 });
  await drainOnce(legacy, { analyze: async () => { throw new FdcRateLimited(120); } });
  assert.equal(legacy.updates[0].patch.payload.fdc_requeues, 6, 'a legacy counter of 5 still has one 429 try left');
});

test('an outage wait never schedules past the 7-day window', async () => {
  const first = new Date(Date.now() - FDC_OUTAGE_WINDOW_MS + 30_000).toISOString();
  const db = fakeWorkerDb({ id: 'job-6', post_id: 'post-6', kind: 'analyze', payload: { fdc_outage_requeues: 9, fdc_first_at: first }, attempts: 1 });
  const before = Date.now();
  assert.deepEqual(await drainOnce(db, { analyze: async () => { throw new FdcUnavailable(); } }), { processed: 1, failed: false });
  const wait = Date.parse(db.calls.find(call => call.name === 'requeue_rate_limited_job').args.p_retry_at) - before;
  assert.ok(wait <= 31_000, 'the last wait ends at the 7-day mark, not 60 minutes later: ' + wait);
});

test('the requeue counter merges into the latest payload without dropping mid-run fields', async () => {
  const db = fakeWorkerDb({ id: 'job-4', post_id: 'post-4', kind: 'correct', payload: { post_ownership: true }, attempts: 1 }, { currentPayload: { post_ownership: true, correction_from_sequence: 7, correction_pending_ids: ['c1'] } });
  assert.deepEqual(await drainOnce(db, { correct: async () => { throw new FdcUnavailable(); } }), { processed: 1, failed: false });
  const patch = db.updates[0].patch.payload;
  assert.ok(Number.isFinite(Date.parse(patch.fdc_first_at)), 'first failure time is stored');
  assert.deepEqual({ ...patch, fdc_first_at: 'stored' }, { post_ownership: true, correction_from_sequence: 7, correction_pending_ids: ['c1'], fdc_requeues: 0, fdc_outage_requeues: 1, fdc_first_at: 'stored' });
  const gone = fakeWorkerDb({ id: 'job-4', post_id: 'post-4', kind: 'correct', payload: {}, attempts: 1 }, { readMissing: true });
  assert.deepEqual(await drainOnce(gone, { correct: async () => { throw new FdcUnavailable(); } }), { processed: 1, failed: false });
  assert.equal(gone.calls.some(call => call.name === 'requeue_rate_limited_job'), false);
});

test('a job no longer running is left to its new owner; counter save and requeue errors surface', async () => {
  const lost = fakeWorkerDb({ id: 'job-3', post_id: 'post-3', kind: 'analyze', payload: {}, attempts: 1 }, { updateResult: { data: null, error: null } });
  assert.deepEqual(await drainOnce(lost, { analyze: async () => { throw new FdcUnavailable(); } }), { processed: 1, failed: false });
  assert.equal(lost.calls.some(call => call.name === 'requeue_rate_limited_job' || call.name === 'fail_job'), false);
  const saveDown = fakeWorkerDb({ id: 'job-3', post_id: 'post-3', kind: 'analyze', payload: {}, attempts: 1 }, { updateError: { message: 'offline' } });
  await assert.rejects(() => drainOnce(saveDown, { analyze: async () => { throw new FdcUnavailable(); } }), /requeue count could not be saved/);
  assert.equal(saveDown.calls.some(call => call.name === 'requeue_rate_limited_job'), false);
  const requeueDown = fakeWorkerDb({ id: 'job-3', post_id: 'post-3', kind: 'analyze', payload: {}, attempts: 1 }, { requeueError: { message: 'offline' } });
  await assert.rejects(() => drainOnce(requeueDown, { analyze: async () => { throw new FdcUnavailable(); } }), /could not be rescheduled/);
  assert.equal(requeueDown.calls.some(call => call.name === 'fail_job'), false);
});

test('while requeued the post shows the busy line; the cap maps to the new unavailable copy', () => {
  assert.equal(failureMessageKey('fdc: rate limited'), 'failureDatabaseBusy');
  assert.equal(messages.en.post.databaseBusy, 'The USDA food database is busy. Retrying automatically.');
  assert.match(messages.ja.post.databaseBusy.replaceAll('\u200b', ''), /自動的に再試行/);
  assert.equal(messages.en.post.databaseOutage, "The USDA food database is down. This meal will finish when it’s back.");
  assert.ok(messages.ja.post.databaseOutage.length > 0 && messages.ja.post.databaseOutage !== messages.en.post.databaseOutage);
  const card = readFileSync(new URL('../src/components/PostCard.tsx', import.meta.url), 'utf8');
  assert.ok(card.includes('<WaitExpectationLines') && card.includes('post={post'), 'PostCard shows the waiting lines from WaitExpectationLines');
  assert.equal(failureMessageKey('fdc: unavailable'), 'failureDatabaseUnavailable');
  assert.equal(messages.en.post.failureDatabaseUnavailable, 'The food database is unavailable right now. Your photo is saved. Try again later.');
  assert.ok(messages.ja.post.failureDatabaseUnavailable.length > 0);
  assert.notEqual(messages.ja.post.failureDatabaseUnavailable, messages.en.post.failureDatabaseUnavailable);
  assert.doesNotMatch(messages.en.post.failureDatabaseUnavailable, /Try again in a minute/);
});

test('the barcode resolver rethrows the outage and never estimates a product', async () => {
  const original = globalThis.fetch; const old = process.env.FDC_API_KEY;
  const oldUrl = process.env.NEXT_PUBLIC_SUPABASE_URL, oldKey = process.env.SUPABASE_SECRET_KEY;
  process.env.FDC_API_KEY = 'fixture-key';
  process.env.NEXT_PUBLIC_SUPABASE_URL ||= 'http://127.0.0.1:54321';
  process.env.SUPABASE_SECRET_KEY ||= 'offline';
  const urls = [];
  globalThis.fetch = async (input) => {
    const url = new URL(typeof input === 'string' ? input : input.url);
    urls.push(url.hostname + url.pathname);
    if (url.hostname === 'api.nal.usda.gov') return new Response(GATEWAY_400, { status: 400, headers: { 'content-type': 'application/json' } });
    if (url.pathname.endsWith('/rest/v1/barcode_corrections')) return Response.json(null);
    if (url.pathname.endsWith('/rest/v1/rpc/barcode_shared_name')) return Response.json(null);
    if (url.hostname === 'world.openfoodfacts.org') throw Error('Outage must not fall back to Open Food Facts');
    throw Error('Unexpected fetch ' + url.href);
  };
  try {
    const { resolveProduct } = await import('../src/lib/fdc/barcode-resolver.ts');
    await assert.rejects(() => resolveProduct('016000275683', 'user-1'), error => error instanceof FdcUnavailable);
    assert.ok(urls.some(u => u.startsWith('api.nal.usda.gov/fdc/v1/foods/search')));
    assert.ok(!urls.some(u => u.startsWith('world.openfoodfacts.org')), 'no fallback source was called');
  } finally { globalThis.fetch = original; if (old === undefined) delete process.env.FDC_API_KEY; else process.env.FDC_API_KEY = old; if (oldUrl === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_URL; else process.env.NEXT_PUBLIC_SUPABASE_URL = oldUrl; if (oldKey === undefined) delete process.env.SUPABASE_SECRET_KEY; else process.env.SUPABASE_SECRET_KEY = oldKey; }
});

test('a barcode lookup during the outage throws FdcUnavailable and the route answers unavailable, not failed', async () => {
  const old = process.env.FDC_API_KEY; process.env.FDC_API_KEY = 'fixture-key';
  try {
    await fakeFdc((req, res) => { res.writeHead(400, { 'content-type': 'application/json' }); res.end(GATEWAY_400); }, async () => {
      await assert.rejects(() => lookupBarcode('016000275683'), error => error instanceof FdcUnavailable);
    });
  } finally { if (old === undefined) delete process.env.FDC_API_KEY; else process.env.FDC_API_KEY = old; }
  // The route turns any lookup error other than a 429 into 502 with the unavailable message code.
  const exports = {};
  const mocks = {
    '@/lib/limits/model-budget': { withModelBudget: async (_db, _who, run) => run() },
    '@/lib/supabase/admin': { createAdminClient: () => ({}) },
    '@/lib/limits/user-cap': { capUser: async () => null },
    'next/server': { NextResponse: { json: (body, init) => Response.json(body, init) } },
    '@/lib/supabase/server': { createClient: async () => ({ auth: { getUser: async () => ({ data: { user: { id: 'user-1', is_anonymous: false } } }) } }) },
    '@/lib/fdc/barcode': { gtinCandidates: value => /^\d{8,14}$/.test(value) ? [value] : [] },
    '@/lib/fdc/barcode-resolver': { resolveProduct: async () => { throw new FdcUnavailable(); } },
    '@/lib/worker/errors': { ApiError },
  };
  vm.runInNewContext(ts.transpileModule(readFileSync(new URL('../src/app/api/fdc/barcode/route.ts', import.meta.url), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, { exports, Response, URL, require: name => { assert.ok(name in mocks, name); return mocks[name]; } });
  const response = await exports.GET(new Request('https://local/api/fdc/barcode?code=016000275683'));
  assert.equal(response.status, 502);
  const body = await response.json();
  assert.equal(body.message_code, 'route_fc3f44ef874c');
  for (const locale of ['en', 'ja']) assert.ok(messages[locale].api.route_fc3f44ef874c.length > 0);
  assert.match(messages.en.api.route_fc3f44ef874c, /temporarily unavailable/i);
});

function fakeOutageDb({ state = { recovered_at: null }, waiting = 0, recovery = 0, claim = true, end = false, released = 0 } = {}) {
  const calls = [], updates = [];
  return {
    calls, updates,
    rpc: async (name, args) => {
      calls.push({ name, args });
      if (name === 'recover_fdc_outage_failed_meals') return { data: recovery, error: null };
      if (name === 'fdc_outage_waiting_jobs') return { data: waiting, error: null };
      if (name === 'note_fdc_outage_start') return { data: true, error: null };
      if (name === 'claim_fdc_outage_probe') return { data: claim, error: null };
      if (name === 'note_fdc_outage_end') return { data: end, error: null };
      if (name === 'release_fdc_outage_jobs') return { data: released, error: null };
      return { data: null, error: null };
    },
    from: table => {
      if (table === 'fdc_outage_state') return {
        select() { return this; }, eq() { return this; },
        maybeSingle: async () => ({ data: state, error: null }),
        update(patch) { updates.push(patch); return { eq() { return this; }, is: async () => ({ data: null, error: null }) }; },
      };
      throw Error('Unexpected table ' + table);
    },
  };
}

test('the one-time recovery runs once and records the outage start once', async () => {
  const marks = [];
  const db = fakeOutageDb({ recovery: 3, waiting: 0 });
  const result = await maintainFdcOutage(db, { probe: async () => 'down', announce: kind => marks.push(kind) });
  assert.deepEqual(result, { recovered: 3, probed: false, released: 0, marks: ['start'] });
  assert.deepEqual(marks, ['start']);
  const recovery = db.calls.find(call => call.name === 'recover_fdc_outage_failed_meals');
  assert.equal(recovery.args.p_since, FDC_OUTAGE_SINCE);
  assert.equal(db.updates.length, 0, 'the SQL function records recovered_at atomically');
  assert.equal(db.calls.filter(call => call.name === 'claim_fdc_outage_probe').length, 0, 'no probe without waiting meals');
  // A second tick after the marker selects none.
  const again = fakeOutageDb({ state: { recovered_at: new Date().toISOString() }, recovery: 9, waiting: 0 });
  const second = await maintainFdcOutage(again, { probe: async () => 'down', announce: kind => marks.push(kind) });
  assert.deepEqual(second, { recovered: 0, probed: false, released: 0, marks: [] });
  assert.equal(again.calls.some(call => call.name === 'recover_fdc_outage_failed_meals'), false);
  assert.deepEqual(marks, ['start']);
});

test('with meals waiting the tick probes only when the claim allows and a generic 400 changes nothing', async () => {
  const marks = [];
  const db = fakeOutageDb({ state: { recovered_at: new Date().toISOString() }, waiting: 4, claim: true });
  let probes = 0;
  const result = await maintainFdcOutage(db, { probe: async () => { probes++; return 'down'; }, announce: kind => marks.push(kind) });
  assert.deepEqual(result, { recovered: 0, probed: true, released: 0, marks: [] });
  assert.equal(probes, 1);
  assert.equal(db.calls.some(call => call.name === 'note_fdc_outage_end'), false);
  assert.equal(db.calls.some(call => call.name === 'release_fdc_outage_jobs'), false);
  assert.equal(db.calls.some(call => call.name === 'note_fdc_outage_start'), false);
  // Within five minutes the SQL claim refuses; no probe is sent.
  const throttled = fakeOutageDb({ state: { recovered_at: new Date().toISOString() }, waiting: 4, claim: false });
  let second = 0;
  assert.deepEqual(await maintainFdcOutage(throttled, { probe: async () => { second++; return 'down'; }, announce: kind => marks.push(kind) }), { recovered: 0, probed: false, released: 0, marks: [] });
  assert.equal(second, 0);
  assert.equal(throttled.calls.some(call => call.name === 'release_fdc_outage_jobs'), false);
});

test('a normal USDA answer records the end once and releases waiting meals a few at a time', async () => {
  const marks = [];
  const db = fakeOutageDb({ state: { recovered_at: new Date().toISOString() }, waiting: 5, claim: true, end: true, released: 3 });
  const result = await maintainFdcOutage(db, { probe: async () => 'up', announce: kind => marks.push(kind) });
  assert.deepEqual(result, { recovered: 0, probed: true, released: 3, marks: ['end'] });
  assert.deepEqual(marks, ['end']);
  assert.equal(db.calls.some(call => call.name === 'note_fdc_outage_end'), true);
  assert.deepEqual(db.calls.find(call => call.name === 'release_fdc_outage_jobs').args, { p_limit: 3, p_stagger_seconds: 20 });
  // The next probe after the end transition does not repeat the mark.
  const later = fakeOutageDb({ state: { recovered_at: new Date().toISOString() }, waiting: 2, claim: true, end: false, released: 2 });
  const second = await maintainFdcOutage(later, { probe: async () => 'up', announce: kind => marks.push(kind) });
  assert.deepEqual(second.marks, []);
  assert.deepEqual(marks, ['end']);
});

test('the start mark is announced only for the SQL transition', async () => {
  const marks = [];
  const first = await noteFdcOutageStart({ rpc: async name => ({ data: name === 'note_fdc_outage_start' ? true : null, error: null }) }, kind => marks.push(kind));
  assert.equal(first, true);
  const again = await noteFdcOutageStart({ rpc: async () => ({ data: false, error: null }) }, kind => marks.push(kind));
  assert.equal(again, false);
  const broken = await noteFdcOutageStart({ rpc: async () => ({ data: null, error: { message: 'down' } }) }, kind => marks.push(kind));
  assert.equal(broken, false);
  assert.deepEqual(marks, ['start']);
});

test('the light probe answers up only for a normal USDA search answer', async () => {
  const old = process.env.FDC_API_KEY; process.env.FDC_API_KEY = 'fixture-key';
  const urls = [];
  try {
    const up = await probeFdcAvailability(async (url, init) => { urls.push(new URL(url)); assert.equal(init.method, 'GET'); return Response.json({ foods: [] }); });
    assert.equal(up, 'up');
    assert.equal(urls[0].hostname, 'api.nal.usda.gov');
    assert.equal(urls[0].pathname, '/fdc/v1/foods/search');
    assert.equal(urls[0].searchParams.get('api_key'), 'fixture-key');
    assert.equal(await probeFdcAvailability(async () => new Response(GATEWAY_400, { status: 400 })), 'down');
    assert.equal(await probeFdcAvailability(async () => Response.json({ notFoods: true })), 'down');
    assert.equal(await probeFdcAvailability(async () => { throw Error('offline'); }), 'down');
  } finally { if (old === undefined) delete process.env.FDC_API_KEY; else process.env.FDC_API_KEY = old; }
  delete process.env.FDC_API_KEY;
  assert.equal(await probeFdcAvailability(async () => { throw Error('must not fetch'); }), 'down');
});
