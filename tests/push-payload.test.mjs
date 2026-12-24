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

test('buildReadyMessage: title leads with the food(s) and puts numbers on the same line; body is empty unless shortened', () => {
  assert.deepEqual(buildReadyMessage({ locale: 'en', items: [item('Espresso')], totals: { calories: 3, protein_g: 0 } }), { title: 'Espresso · 3 kcal · 0 g protein', body: '' });
  assert.deepEqual(buildReadyMessage({ locale: 'en', items: [item('Miso ramen with a soft egg')], totals: totals() }), { title: 'Miso ramen with a soft egg · 512 kcal · 21 g protein', body: '' });
  assert.deepEqual(buildReadyMessage({ locale: 'en', items: [item('Rice'), item('Egg')], totals: totals() }), { title: 'Rice, Egg · 512 kcal · 21 g protein', body: '' });
  assert.deepEqual(buildReadyMessage({ locale: 'en', items: [item('Miso ramen'), item('Pork gyoza'), item('Green tea')], totals: totals() }), { title: 'Miso ramen, Pork gyoza +1 · 512 kcal · 21 g protein', body: 'Miso ramen, Pork gyoza, Green tea' });
  assert.deepEqual(buildReadyMessage({ locale: 'ja', items: [item('味噌ラーメン'), item('餃子')], totals: totals() }), { title: '味噌ラーメン、餃子 · 512 kcal · たんぱく質 21 g', body: '' });
  assert.deepEqual(buildReadyMessage({ locale: 'ja', items: [item('味噌ラーメン'), item('餃子'), item('緑茶')], totals: totals() }), { title: '味噌ラーメン、餃子 他1件 · 512 kcal · たんぱく質 21 g', body: '味噌ラーメン、餃子、緑茶' });
});

test('buildReadyMessage: a title over 60 chars shortens only the foods part, first to first name +N then with an ellipsis', () => {
  const two = buildReadyMessage({ locale: 'en', items: [item('Miso ramen with a soft egg'), item('Pork gyoza')], totals: totals() });
  assert.equal(two.title, 'Miso ramen with a soft egg +1 · 512 kcal · 21 g protein');
  assert.equal(two.body, 'Miso ramen with a soft egg, Pork gyoza');
  const three = buildReadyMessage({ locale: 'en', items: [item('A'.repeat(40)), item('B'.repeat(40)), item('C')], totals: totals() });
  assert.ok([...three.title].length <= 60, 'title stays within 60 chars');
  assert.equal(three.title, 'A'.repeat(30) + '… +2 · 512 kcal · 21 g protein');
  assert.equal(three.body, 'A'.repeat(40) + ', ' + 'B'.repeat(40) + ', C');
  const cut = buildReadyMessage({ locale: 'en', items: [item('A'.repeat(80))], totals: totals() });
  assert.equal([...cut.title].length, 60);
  assert.equal(cut.title, 'A'.repeat(33) + '… · 512 kcal · 21 g protein');
  assert.equal(cut.body, 'A'.repeat(80));
  const sep = buildReadyMessage({ locale: 'en', items: [item('A'.repeat(54)), item('B'.repeat(40)), item('C')], totals: totals() });
  assert.ok([...sep.title].length <= 60, 'title stays within 60 chars');
  assert.ok(sep.title.endsWith('+2 · 512 kcal · 21 g protein'), 'the numbers and +N survive');
  assert.ok(!sep.title.includes(',…'), 'no dangling separator before the ellipsis');
  assert.equal(buildReadyMessage({ locale: 'en', items: [item('A'.repeat(58) + ' extra topping and more words')], totals: totals() }).title.includes(' …'), false, 'no trailing space before the ellipsis');
});

test('buildReadyMessage: numbers are never cut; very long numbers may exceed 60 but stay whole', () => {
  for (const locale of ['en', 'ja']) {
    const message = buildReadyMessage({ locale, items: [item('A'.repeat(80)), item('B'.repeat(80))], totals: totals({ calories: 123456, protein_g: 1234 }) });
    assert.ok(message.title.includes(locale === 'en' ? '123,456 kcal · 1,234 g protein' : '123,456 kcal · たんぱく質 1,234 g'), 'numbers stay whole');
    assert.ok(message.title.endsWith(locale === 'en' ? '123,456 kcal · 1,234 g protein' : '123,456 kcal · たんぱく質 1,234 g'));
    assert.ok([...message.body].length <= 120, 'body stays within 120 chars');
  }
});

test('buildReadyMessage: a long caption shortens with an ellipsis and keeps an empty body', () => {
  const caption = 'Slow-cooked miso ramen with a soft-boiled egg and scallions';
  const message = buildReadyMessage({ locale: 'en', items: [], totals: totals(), caption });
  assert.equal([...message.title].length, 60);
  assert.ok(message.title.endsWith('… · 512 kcal · 21 g protein'), 'numbers stay whole after the caption cut');
  assert.equal(message.body, '');
});

test('buildReadyMessage: numbers alone over 60 chars keep the whole numbers and never throw', () => {
  const message = buildReadyMessage({ locale: 'en', items: [item('Rice')], totals: totals({ calories: 1234567890123456, protein_g: 98765432109876 }) });
  assert.equal(message.title, '… · 1,234,567,890,123,456 kcal · 98,765,432,109,876 g protein');
  assert.ok([...message.title].length > 60, 'title exceeds 60 because the numbers must stay whole');
  assert.equal(message.body, 'Rice');
});

test('buildReadyMessage: caption, fallback title and empty body when there is no food list to show', () => {
  assert.deepEqual(buildReadyMessage({ locale: 'en', items: [], totals: totals(), caption: '  Oatmeal\nwith berries ' }), { title: 'Oatmeal · 512 kcal · 21 g protein', body: '' });
  assert.deepEqual(buildReadyMessage({ locale: 'en', items: [], totals: totals(), caption: '   ' }), { title: 'Your meal · 512 kcal · 21 g protein', body: '' });
  assert.deepEqual(buildReadyMessage({ locale: 'ja', items: [], totals: totals(), caption: null }), { title: '食事 · 512 kcal · たんぱく質 21 g', body: '' });
  assert.deepEqual(buildReadyMessage({ locale: 'en', items: [], totals: totals() }), { title: 'Your meal · 512 kcal · 21 g protein', body: '' });
  assert.equal(buildReadyMessage({ locale: 'en', items: [], totals: totals(), caption: '\n  Oatmeal\nwith berries' }).title, 'Oatmeal · 512 kcal · 21 g protein');
});

test('buildReadyMessage: missing numbers say unavailable or the short phrase; trace only says trace', () => {
  assert.deepEqual(buildReadyMessage({ locale: 'en', items: [item('Rice')], totals: totals({ calories: null }) }), { title: 'Rice · Calories unavailable · 21 g protein', body: '' });
  assert.deepEqual(buildReadyMessage({ locale: 'en', items: [item('Rice')], totals: totals({ missing: { calories: ['Rice'] } }) }), { title: 'Rice · Calories unavailable · 21 g protein', body: '' });
  assert.deepEqual(buildReadyMessage({ locale: 'en', items: [item('Rice')], totals: totals({ protein_g: null }) }), { title: 'Rice · 512 kcal · Protein unavailable', body: '' });
  assert.deepEqual(buildReadyMessage({ locale: 'en', items: [item('Rice')], totals: totals({ missing: { protein_g: ['Rice'] } }) }), { title: 'Rice · 512 kcal · Protein unavailable', body: '' });
  assert.deepEqual(buildReadyMessage({ locale: 'en', items: [item('Toast')], totals: { calories: null, protein_g: null } }), { title: 'Toast · numbers unavailable', body: '' });
  assert.deepEqual(buildReadyMessage({ locale: 'ja', items: [item('ご飯')], totals: { calories: null, protein_g: null } }), { title: 'ご飯 · 数値は不明', body: '' });
  assert.deepEqual(buildReadyMessage({ locale: 'en', items: [item('Rice')], totals: { calories: null, protein_g: null, traceOnly: ['calories', 'protein_g'] } }), { title: 'Rice · trace kcal · trace protein', body: '' });
  assert.deepEqual(buildReadyMessage({ locale: 'ja', items: [item('ご飯')], totals: { calories: null, protein_g: null, traceOnly: ['calories', 'protein_g'] } }), { title: 'ご飯 · 微量 kcal · たんぱく質 微量', body: '' });
});

test('buildReadyMessage: a missing food outranks a trace-only item (mixed meal says unavailable)', () => {
  const mixed = { calories: 0, protein_g: 0, traceOnly: ['calories', 'protein_g'], missing: { calories: ['Other'], protein_g: ['Other'] } };
  assert.equal(buildReadyMessage({ locale: 'en', items: [item('Rice'), item('Other')], totals: mixed }).title, 'Rice, Other · numbers unavailable');
  const half = { calories: 0, protein_g: null, traceOnly: ['calories', 'protein_g'], missing: { calories: ['Other'] } };
  assert.equal(buildReadyMessage({ locale: 'en', items: [item('Rice'), item('Other')], totals: half }).title, 'Rice, Other · Calories unavailable · trace protein');
  const jaMixed = buildReadyMessage({ locale: 'ja', items: [item('ご飯'), item('Other')], totals: mixed });
  assert.equal(jaMixed.title, 'ご飯、Other · 数値は不明');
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
    assert.equal(delivered[0].title, 'Miso ramen with a soft egg +1 · 792 kcal · 33 g protein');
    assert.equal(delivered[0].body, 'Miso ramen with a soft egg, Pork gyoza');
    assert.equal(delivered[0].postId, 'meal');
    assert.ok(!JSON.stringify(delivered[0]).includes('Your meal is ready'), 'the old generic ready title is gone');
    assert.ok(touched.includes('current_post_items') && touched.includes('item_nutrition'));
    assert.ok(!touched.includes('post_media'), 'no media is read for a notification');

    delivered.length = 0;
    await sendPostPush(fakeAdmin({ post: { user_id: 'owner', status: 'ready', author_locale: 'ja', caption: 'ラーメン' }, items: [{ id: 'i1', name: '味噌ラーメン', nutrition: { calories: 512, protein_g: 21 } }] }), 'meal');
    assert.equal(delivered[0].title, '味噌ラーメン · 512 kcal · たんぱく質 21 g');
    assert.equal(delivered[0].body, '');

    delivered.length = 0;
    await sendPostPush(fakeAdmin({ post: { user_id: 'owner', status: 'ready', author_locale: null, caption: 'Toast' }, items: [{ id: 'i1', name: 'Toast', nutrition: { calories: 120, protein_g: 4 } }] }), 'meal');
    assert.equal(delivered[0].title, 'Toast · 120 kcal · 4 g protein', 'null author_locale falls back to EN');
    assert.equal(delivered[0].body, '');
  }
});

test('sendPostPush: missing numbers say unavailable; a failed item read still notifies with fallback title and both unavailable', async () => {
  {
    delivered.length = 0;
    await sendPostPush(fakeAdmin({ post: { user_id: 'owner', status: 'ready', author_locale: 'en', caption: 'Toast' }, items: [{ id: 'i1', name: 'Toast', nutrition: { calories: null, protein_g: null } }] }), 'meal');
    assert.equal(delivered[0].title, 'Toast · numbers unavailable');
    assert.equal(delivered[0].body, '');

    delivered.length = 0;
    await sendPostPush(fakeAdmin({ post: { user_id: 'owner', status: 'ready', author_locale: 'en', caption: 'Toast' }, failItems: true }), 'meal');
    assert.equal(delivered.length, 1, 'a failed item read still notifies');
    assert.equal(delivered[0].title, 'Your meal · numbers unavailable');
    assert.equal(delivered[0].body, '');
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
