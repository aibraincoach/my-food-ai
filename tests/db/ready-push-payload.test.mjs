// #1465: a real ready meal through the pipeline sends the finished-meal push with
// the detected food(s) and their numbers (author_locale decides EN/JA; missing
// numbers say unavailable). Disposable stack only: loopback Supabase + fake Meta.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import {createRequire} from 'node:module';
import {spawnSync} from 'node:child_process';
import {createClient} from '@supabase/supabase-js';
import webpush from 'web-push';
import {startFakeMeta} from '../fake-meta/server.mjs';

assert.equal(process.env.MFA_TEST_DISPOSABLE, '1', 'disposable stack marker required');
const endpoint = process.env.NEXT_PUBLIC_SUPABASE_URL, database = process.env.SUPABASE_DB_URL;
assert.equal(new URL(endpoint).hostname, '127.0.0.1');
assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(new URL(database).hostname), 'disposable loopback database required');
const sql = input => { const r = spawnSync('/usr/bin/psql', [database, '-XqAt', '-v', 'ON_ERROR_STOP=1'], {input, encoding: 'utf8', timeout: 10000}); assert.equal(r.status, 0, r.stderr); return r.stdout.trim(); };
const owner = '14650000-0000-4000-8000-000000000001';
const checked = r => { assert.equal(r.error, null, JSON.stringify(r.error)); return r.data; };
const answer = name => ({status: 'completed', output: [{type: 'message', content: [{type: 'output_text', text: JSON.stringify({nutrition_label: false, needs_input: null, summary: name, items: [{name, portion_grams: 100, portion_text: '100 g', region_index: null, confidence: 1}]})}]}], usage: {input_tokens: 1, output_tokens: 1}});
const nutrition = (calories, protein) => ({calories, protein_g: protein, carbs_g: 20, fat_g: 8, fibre_g: 1, sugar_g: 1, sodium_mg: 100, micronutrients: [], source_ref: '123', food_category: 'Meat'});

test('real ready meals push what was detected and its numbers, in the author locale, with missing numbers saying unavailable', async () => {
  const responses = {'spark-identify.json': answer('Miso ramen with a soft egg')};
  const fake = await startFakeMeta(responses), oldFetch = globalThis.fetch, oldPush = webpush.sendNotification;
  const envNames = ['MODEL_API_BASE_URL', 'MODEL_API_KEY', 'NEXT_PUBLIC_VAPID_PUBLIC_KEY', 'VAPID_PRIVATE_KEY', 'VAPID_SUBJECT'], previous = envNames.map(name => process.env[name]);
  const pushed = [];
  try {
    process.env.MODEL_API_BASE_URL = fake.baseURL; process.env.MODEL_API_KEY = 'offline';
    for (const name of envNames.slice(2)) process.env[name] = 'fixture';
    globalThis.fetch = (input, ...args) => { const u = new URL(typeof input === 'string' || input instanceof URL ? input : input.url); assert.equal(u.hostname, '127.0.0.1', 'no external network'); return oldFetch(input, ...args); };
    webpush.sendNotification = async (_subscription, payload) => pushed.push(JSON.parse(payload));
    const admin = createClient(endpoint, process.env.SUPABASE_SECRET_KEY, {auth: {persistSession: false}});
    const {analyzePost} = await import('../../src/lib/pipeline/analyze.ts');
    const require = createRequire(import.meta.url), exports = {};
    const render = {renderResultsCard: async (a, id, job) => checked(await a.rpc('mark_post_ready', {p_post_id: id, p_job_id: job ?? null})) === true};
    vm.runInNewContext(ts.transpileModule(fs.readFileSync(new URL('../../src/lib/pipeline/persist.ts', import.meta.url), 'utf8'), {compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022}}).outputText, {exports, console, process, require: name => name === './results-card' ? render : require(name.startsWith('./') ? '../../src/lib/pipeline/' + name.slice(2) : name)});
    sql(`insert into auth.users(id,email)values('${owner}','ready1465-pipeline.invalid');insert into profiles(id,handle)values('${owner}','ready1465_pipeline');insert into push_subscriptions(user_id,endpoint,keys)values('${owner}','https://fcm.googleapis.com/ready1465-fixture','{"p256dh":"${'A'.repeat(87)}","auth":"${'A'.repeat(22)}"}');`);
    const cases = [
      {id: '14650000-0000-4000-8000-000000000010', name: 'Miso ramen with a soft egg', locale: 'en', caption: 'Ramen', nutrition: nutrition(512, 21), expectTitle: 'Miso ramen with a soft egg', expectBody: '512 kcal · 21 g protein'},
      {id: '14650000-0000-4000-8000-000000000011', name: 'Toast', locale: 'en', caption: 'Toast', nutrition: nutrition(null, null), expectTitle: 'Toast', expectBody: 'Calories unavailable · Protein unavailable'},
      {id: '14650000-0000-4000-8000-000000000012', name: '味噌ラーメン', locale: 'ja', caption: 'ラーメン', nutrition: nutrition(512, 21), expectTitle: '味噌ラーメン', expectBody: '512 kcal · たんぱく質 21 g'},
    ];
    for (const c of cases) {
      responses['spark-identify.json'] = answer(c.name);
      // SET LOCAL and a transaction-local set_config need one explicit transaction,
      // or the setting is gone before the insert runs.
      sql(`${c.locale === 'ja' ? `begin; set local role service_role; select set_config('mfa.author_locale','ja',true);` : ''}insert into posts(id,user_id,caption,eaten_at,status)values('${c.id}','${owner}','${c.caption}','2026-12-02T12:08Z','processing');insert into jobs(post_id,kind,status,payload)values('${c.id}','analyze','running','{}');${c.locale === 'ja' ? ' commit;' : ''}`);
      const job = sql(`select id from jobs where post_id='${c.id}'and kind='analyze'and status='running'order by created_at limit 1;`);
      const named = await analyzePost(admin, c.id, '', job);
      const before = pushed.length;
      await exports.persistAnalysis(admin, named, [c.nutrition], job);
      const post = checked(await admin.from('posts').select('status').eq('id', c.id).single());
      assert.equal(post.status, 'ready', c.name + ' is ready');
      const sent = pushed.slice(before).filter(p => p.title !== 'Your meal needs a reply');
      assert.equal(sent.length, 1, c.name + ': one ready push');
      assert.deepEqual(Object.keys(sent[0]).sort(), ['body', 'postId', 'title']);
      assert.equal(sent[0].title, c.expectTitle);
      assert.equal(sent[0].body, c.expectBody);
      assert.equal(sent[0].postId, c.id);
      assert.ok(!JSON.stringify(sent[0]).includes('Your meal is ready'), 'the old generic ready title is gone');
    }
    assert.equal(fake.calls.filter(c => c.schema === 'identify').length, 3, 'one scripted identify per meal');
  } finally {
    webpush.sendNotification = oldPush; globalThis.fetch = oldFetch;
    envNames.forEach((name, i) => { if (previous[i] === undefined) delete process.env[name]; else process.env[name] = previous[i]; });
    await fake.close();
    sql(`delete from posts where user_id='${owner}';delete from profiles where id='${owner}';delete from auth.users where id='${owner}';`);
    assert.equal(sql(`select count(*)from auth.users where id='${owner}'`), '0');
  }
});
