// node --import tsx --test tests/push-payload.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';
import Module, { createRequire } from 'node:module';

const originalLoad = Module._load;
const delivered = [];
Module._load = function (name, ...args) {
  if (name === 'web-push') return { sendNotification: async (_subscription, payload) => delivered.push(JSON.parse(payload)) };
  return originalLoad.call(this, name, ...args);
};
let sendPostPush, buildReadyMessage;
try {
  const require = createRequire(import.meta.url);
  ({ sendPostPush } = require('../src/lib/push/send.ts'));
  ({ buildReadyMessage } = require('../src/lib/push/ready-message.ts'));
} finally { Module._load = originalLoad; }

const totals = (overrides = {}) => ({ calories: 512, protein_g: 21, ...overrides });
const item = name => ({ name });

test('buildReadyMessage: title names 1, 2 and 3+ detected foods in EN and JA', () => {
  assert.deepEqual(buildReadyMessage({ locale: 'en', items: [item('Miso ramen with a soft egg')], totals: totals() }), { title: 'Miso ramen with a soft egg', body: '512 kcal · 21 g protein' });
  assert.equal(buildReadyMessage({ locale: 'en', items: [item('Miso ramen with a soft egg'), item('Pork gyoza')], totals: totals() }).title, 'Miso ramen with a soft egg, Pork gyoza');
  assert.equal(buildReadyMessage({ locale: 'en', items: [item('Miso ramen'), item('Pork gyoza'), item('Green tea')], totals: totals() }).title, 'Miso ramen, Pork gyoza +1');
  assert.equal(buildReadyMessage({ locale: 'ja', items: [item('味噌ラーメン'), item('餃子')], totals: totals() }).title, '味噌ラーメン、餃子');
  const ja3 = buildReadyMessage({ locale: 'ja', items: [item('味噌ラーメン'), item('餃子'), item('緑茶')], totals: totals() });
  assert.equal(ja3.title, '味噌ラーメン、餃子 他1件');
  assert.equal(ja3.body, '512 kcal · たんぱく質 21 g');
});

test('buildReadyMessage: long names truncate to 60 chars with an ellipsis; caption and fallback titles', () => {
  const long = buildReadyMessage({ locale: 'en', items: [item('A'.repeat(80))], totals: totals() });
  assert.equal([...long.title].length, 60);
  assert.ok(long.title.endsWith('…'));
  assert.equal(buildReadyMessage({ locale: 'en', items: [], totals: totals(), caption: '  Oatmeal\nwith berries ' }).title, 'Oatmeal');
  assert.equal(buildReadyMessage({ locale: 'en', items: [], totals: totals(), caption: '   ' }).title, 'Your meal');
  assert.equal(buildReadyMessage({ locale: 'ja', items: [], totals: totals(), caption: null }).title, '食事');
  assert.equal(buildReadyMessage({ locale: 'en', items: [], totals: totals() }).body, '512 kcal · 21 g protein');
});

test('buildReadyMessage: long 3+ names keep the +N count, no space before the ellipsis, blank caption lines skipped', () => {
  const three = buildReadyMessage({ locale: 'en', items: [item('A'.repeat(40)), item('B'.repeat(40)), item('C')], totals: totals() });
  assert.ok([...three.title].length <= 60, 'title stays within 60 chars');
  assert.ok(three.title.endsWith('+1'), 'the count suffix survives long names');
  const cut = buildReadyMessage({ locale: 'en', items: [item('A'.repeat(58) + ' extra topping and more words')], totals: totals() });
  assert.ok(!cut.title.includes(' …'), 'no trailing space before the ellipsis');
  assert.ok(cut.title.endsWith('A…'), 'cut lands exactly at the word boundary');
  const sep = buildReadyMessage({ locale: 'en', items: [item('A'.repeat(54)), item('B'.repeat(40)), item('C')], totals: totals() });
  assert.ok(sep.title.endsWith('+1'), 'the count suffix survives the separator cut');
  assert.ok(!sep.title.includes(',…'), 'no dangling separator before the ellipsis');
  assert.equal(buildReadyMessage({ locale: 'en', items: [], totals: totals(), caption: '\n  Oatmeal\nwith berries' }).title, 'Oatmeal');
});

test('buildReadyMessage: missing, partial and trace-only numbers say unavailable or trace, never 0', () => {
  assert.equal(buildReadyMessage({ locale: 'en', items: [item('Rice')], totals: totals({ calories: null }) }).body, 'Calories unavailable · 21 g protein');
  assert.equal(buildReadyMessage({ locale: 'en', items: [item('Rice')], totals: totals({ missing: { calories: ['Rice'] } }) }).body, 'Calories unavailable · 21 g protein');
  assert.equal(buildReadyMessage({ locale: 'en', items: [item('Rice')], totals: totals({ protein_g: null }) }).body, '512 kcal · Protein unavailable');
  assert.equal(buildReadyMessage({ locale: 'en', items: [item('Rice')], totals: totals({ missing: { protein_g: ['Rice'] } }) }).body, '512 kcal · Protein unavailable');
  assert.equal(buildReadyMessage({ locale: 'en', items: [item('Rice')], totals: { calories: null, protein_g: null } }).body, 'Calories unavailable · Protein unavailable');
  assert.equal(buildReadyMessage({ locale: 'en', items: [item('Rice')], totals: { calories: null, protein_g: null, traceOnly: ['calories', 'protein_g'] } }).body, 'trace kcal · trace protein');
  assert.equal(buildReadyMessage({ locale: 'ja', items: [item('ご飯')], totals: { calories: null, protein_g: null, traceOnly: ['calories', 'protein_g'] } }).body, '微量 kcal · たんぱく質 微量');
  assert.equal(buildReadyMessage({ locale: 'ja', items: [item('ご飯')], totals: { calories: null, protein_g: null } }).body, 'カロリーは不明 · たんぱく質は不明');
  for (const locale of ['en', 'ja']) {
    const message = buildReadyMessage({ locale, items: [item('A'.repeat(80)), item('B'.repeat(80))], totals: totals({ calories: 123456, protein_g: 1234 }) });
    assert.ok([...message.title].length <= 60, 'title stays within 60 chars');
    assert.ok([...message.body].length <= 45, 'body stays within 45 chars');
  }
});

test('buildReadyMessage: a missing food outranks a trace-only item (mixed meal says unavailable)', () => {
  const mixed = { calories: 0, protein_g: 0, traceOnly: ['calories', 'protein_g'], missing: { calories: ['Other'], protein_g: ['Other'] } };
  assert.equal(buildReadyMessage({ locale: 'en', items: [item('Rice'), item('Other')], totals: mixed }).body, 'Calories unavailable · Protein unavailable');
  const half = { calories: 0, protein_g: null, traceOnly: ['calories', 'protein_g'], missing: { calories: ['Other'] } };
  assert.equal(buildReadyMessage({ locale: 'en', items: [item('Rice'), item('Other')], totals: half }).body, 'Calories unavailable · trace protein');
  const jaMixed = buildReadyMessage({ locale: 'ja', items: [item('ご飯'), item('Other')], totals: mixed });
  assert.equal(jaMixed.body, 'カロリーは不明 · たんぱく質は不明');
});

function fakeAdmin({ post, items = [], failItems = false, touched = [] }) {
  const subscription = { id: 's', endpoint: 'https://fcm.googleapis.com/fixture', keys: { p256dh: 'A'.repeat(87), auth: 'A'.repeat(22) } };
  const thenable = value => { const q = { select() { return q; }, eq() { return q; }, order() { return q; }, limit() { return q; }, in() { return q; }, maybeSingle() { return q; }, then(resolve) { return Promise.resolve(value).then(resolve); } }; return q; };
  return {
    from(table) {
      touched.push(table);
      if (table === 'posts') return thenable({ data: post, error: null });
      if (table === 'jobs') return thenable({ data: null, error: null });
      if (table === 'push_subscriptions') return thenable({ data: [subscription], error: null });
      if (table === 'current_post_items') {
        if (failItems) return thenable({ data: null, error: { message: 'read failed' }, status: 503 });
        return thenable({ data: items.map(row => ({ id: row.id, name: row.name, portion_text: null, portion_grams: null, box: null, mask_path: null, source: 'model', gtin: null, supersedes: null, not_eaten_grams: null, not_eaten_calories: null, count_text: null, not_eaten_count_text: null })), error: null, status: 200 });
      }
      if (table === 'item_nutrition') {
        return thenable({ data: items.filter(row => row.nutrition).map(row => ({ post_item_id: row.id, calories: null, protein_g: null, carbs_g: null, fat_g: null, fibre_g: null, sugar_g: null, sodium_mg: null, micronutrients: [], source_ref: null, food_category: null, resolution: null, ...row.nutrition })), error: null, status: 200 });
      }
      throw Error('unexpected table ' + table);
    },
    storage: { from: () => { throw new Error('a push must not sign or read any storage object'); } },
  };
}

const envNames = ['NEXT_PUBLIC_VAPID_PUBLIC_KEY', 'VAPID_PRIVATE_KEY', 'VAPID_SUBJECT'];
const previous = envNames.map(name => process.env[name]);
for (const name of envNames) process.env[name] = 'fixture';
test.after(() => { envNames.forEach((name, i) => { if (previous[i] === undefined) delete process.env[name]; else process.env[name] = previous[i]; }); });

test('sendPostPush: a ready meal pushes its detected foods and numbers in the author locale; payload keys stay {title, body, postId}', async () => {
  {
    delivered.length = 0;
    const touched = [];
    const items = [
      { id: 'i1', name: 'Miso ramen with a soft egg', nutrition: { calories: 512, protein_g: 21 } },
      { id: 'i2', name: 'Pork gyoza', nutrition: { calories: 280, protein_g: 12 } },
    ];
    await sendPostPush(fakeAdmin({ post: { user_id: 'owner', status: 'ready', author_locale: 'en', caption: 'Ramen' }, items, touched }), 'meal');
    assert.equal(delivered.length, 1);
    assert.deepEqual(Object.keys(delivered[0]).sort(), ['body', 'postId', 'title']);
    assert.equal(delivered[0].title, 'Miso ramen with a soft egg, Pork gyoza');
    assert.equal(delivered[0].body, '792 kcal · 33 g protein');
    assert.equal(delivered[0].postId, 'meal');
    assert.ok(!JSON.stringify(delivered[0]).includes('Your meal is ready'), 'the old generic ready title is gone');
    assert.ok(touched.includes('current_post_items') && touched.includes('item_nutrition'));
    assert.ok(!touched.includes('post_media'), 'no media is read for a notification');

    delivered.length = 0;
    await sendPostPush(fakeAdmin({ post: { user_id: 'owner', status: 'ready', author_locale: 'ja', caption: 'ラーメン' }, items: [{ id: 'i1', name: '味噌ラーメン', nutrition: { calories: 512, protein_g: 21 } }] }), 'meal');
    assert.equal(delivered[0].title, '味噌ラーメン');
    assert.equal(delivered[0].body, '512 kcal · たんぱく質 21 g');

    delivered.length = 0;
    await sendPostPush(fakeAdmin({ post: { user_id: 'owner', status: 'ready', author_locale: null, caption: 'Toast' }, items: [{ id: 'i1', name: 'Toast', nutrition: { calories: 120, protein_g: 4 } }] }), 'meal');
    assert.equal(delivered[0].title, 'Toast', 'null author_locale falls back to EN');
    assert.equal(delivered[0].body, '120 kcal · 4 g protein');
  }
});

test('sendPostPush: missing numbers say unavailable; a failed item read still notifies with fallback title and both unavailable', async () => {
  {
    delivered.length = 0;
    await sendPostPush(fakeAdmin({ post: { user_id: 'owner', status: 'ready', author_locale: 'en', caption: 'Toast' }, items: [{ id: 'i1', name: 'Toast', nutrition: { calories: null, protein_g: null } }] }), 'meal');
    assert.equal(delivered[0].title, 'Toast');
    assert.equal(delivered[0].body, 'Calories unavailable · Protein unavailable');

    delivered.length = 0;
    await sendPostPush(fakeAdmin({ post: { user_id: 'owner', status: 'ready', author_locale: 'en', caption: 'Toast' }, failItems: true }), 'meal');
    assert.equal(delivered.length, 1, 'a failed item read still notifies');
    assert.equal(delivered[0].title, 'Your meal');
    assert.equal(delivered[0].body, 'Calories unavailable · Protein unavailable');
  }
});

test('sendPostPush: a question push stays title-only and never reads items or puts the question text in the payload', async () => {
  {
    delivered.length = 0;
    const touched = [];
    await sendPostPush(fakeAdmin({ post: { user_id: 'owner', status: 'needs_input', needs_input: { question: 'How much rice did you eat?' }, author_locale: 'en' }, touched }), 'meal', 'How much rice did you eat?');
    assert.equal(delivered.length, 1);
    assert.deepEqual(Object.keys(delivered[0]).sort(), ['postId', 'title']);
    assert.equal(delivered[0].title, 'Your meal needs a reply');
    assert.ok(!JSON.stringify(delivered[0]).includes('rice'), 'the question text must not be in the payload');
    assert.ok(!touched.includes('current_post_items'), 'question pushes do not read meal items');
    assert.ok(!touched.includes('post_media'), 'no media is read for a notification');
  }
});
