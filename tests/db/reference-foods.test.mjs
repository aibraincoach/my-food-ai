// Real PostgreSQL and PostgREST. A few made-up rows in a table the test empties again; needs an empty disposable table.
// The Japanese table is searched too; it may be full or empty here, so its rows are left out of the comparisons.
import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {createClient} from '@supabase/supabase-js';
import {createAdminClient} from '../../src/lib/supabase/admin.ts';
import {importSql} from '../../scripts/food-tables/import-sql.mjs';

const db = process.env.TEST_SQL_DATABASE_URL;
const psql = input => { assert.equal(process.env.MFA_TEST_DISPOSABLE, '1'); assert.equal(new URL(db).hostname, '127.0.0.1'); return spawnSync('psql', ['-XqAt', '--dbname', db, '-v', 'ON_ERROR_STOP=1'], {input, encoding: 'utf8'}); };
const sql = input => { const r = psql(input); assert.equal(r.status, 0, r.stderr); return r.stdout.trim(); };
const food = (table, record, name, nutrients = {}, marks = {}) => ({table, record, release: 'test', name, other_names: null, food_group: null, nutrients: {1003: 1, 1004: 1, 1005: 1, 1008: 20, ...nutrients}, marks, portions: [], sha256: 'a'.repeat(64)});
const load = async foods => { let text = ''; for await (const part of importSql(foods.map(row => JSON.stringify(row)))) text += part; return text; };
/** The database's own answer, before the app gives it the matcher's shape. */
const search = async (admin, query, japanese = null) => { const {data, error} = await admin.rpc('search_reference_foods', {p_query: query, p_name_ja: japanese}); assert.equal(error, null); return data; };

test('food tables: import, search, places for each table, and who may read them', async t => {
  assert.equal(sql('select count(*) from reference_foods'), '0', 'needs an empty disposable table');
  t.after(() => sql('delete from reference_foods'));
  const many = Array.from({length: 40}, (_, i) => food('usda-sr', String(100 + i), `Noodles, plain, cooked, sort ${i}`));
  sql(await load([...many, food('uk', '11-1', 'Noodles in a very long name that puts the matching word among many others, boiled, plain\tand\\odd'), food('canada', '7', 'Pie, apple'), food('canada', '8', 'Apple, raw'),
    food('usda-foundation', '9', 'Celery, raw', {1008: undefined, 2047: 14}), food('uk', '17-1', 'Tea, black', {1004: undefined}, {1004: 'trace'})]));
  const admin = createAdminClient(), names = async query => (await search(admin, query)).filter(row => row.food_table !== 'japan').map(row => `${row.food_table} ${row.name}`);

  await t.test('the food itself comes before a dish made with it', async () => assert.deepEqual(await names('apples'), ['canada Apple, raw', 'canada Pie, apple']));
  await t.test('a large table does not push a small one out', async () => { const found = await names('plain cooked noodles'); assert.equal((await search(admin, 'plain cooked noodles')).length, 30); assert.ok(found.some(name => name.startsWith('uk '))); assert.ok(found.some(name => name.includes('\tand\\odd')), 'text survives the import exactly'); });
  await t.test('a trace stays a trace, and USDA calories under their other code are kept', async () => {
    const tea = (await search(admin, 'black tea')).find(row => row.food_table === 'uk'); assert.equal(tea.nutrients['1004'], undefined); assert.equal(tea.marks['1004'], 'trace');
    assert.equal((await search(admin, 'celery')).find(row => row.food_table === 'usda-foundation').nutrients['2047'], 14);
  });
  await t.test('no words, quotes and query signs are ordinary text', async () => { for (const query of ['', '   ', '!!!', 'the of']) assert.deepEqual(await names(query), []); assert.deepEqual((await names("apple' | & :* (raw")).slice(0, 2), ['canada Apple, raw', 'canada Pie, apple']); });
  await t.test('the Japanese table is searched where it is', async () => {
    const had = sql("select count(*) from jp_foods where food_number='01088'"); if (had === '0') return t.diagnostic('Japanese table is empty on this stack');
    const rice = (await search(admin, 'cooked rice meshi')).find(row => row.record === '01088'); assert.equal(rice.food_table, 'japan'); assert.equal(rice.nutrients['1008'], 156); assert.match(rice.other_names, /\p{Script=Han}/u);
    assert.ok((await search(admin, 'cooked rice', '納豆')).some(row => row.food_table === 'japan' && row.other_names.includes('納豆')), 'a Japanese name finds the record by that name');
    for (const one of ['卵', '米']) assert.ok((await search(admin, 'zzz', one)).slice(0, 3).every(row => row.other_names.includes(one)) && (await search(admin, 'zzz', one)).length > 0, 'a name of one character finds records too');
    assert.ok((await search(admin, 'zzz', '卵　たまご')).length > 0, 'a full-width space is no part of the name');
    assert.ok((await search(admin, 'tamagoyaki')).slice(0, 2).every(row => /Tamago-yaki/.test(row.name)), 'a word the table writes with a hyphen is found written as one');
  });
  await t.test('a new import replaces only the tables it holds', async () => { sql(await load([food('canada', '8', 'Apple, raw')])); assert.equal(sql("select string_agg(food_table||':'||n,' ' order by food_table) from (select food_table,count(*) n from reference_foods group by 1) x"), 'canada:1 uk:2 usda-foundation:1 usda-sr:40'); });
  await t.test('a food without calories or a macro is refused, and the import leaves nothing behind', async () => {
    for (const bad of [{1008: undefined}, {1005: undefined}]) assert.notEqual(psql(await load([food('uk', '1', 'Bad', bad)])).status, 0);
    assert.equal(sql("select count(*) from reference_foods where food_table='uk'"), '2');
  });
  await t.test('the public key can neither read nor search', async () => {
    const visitor = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY, {auth: {persistSession: false}});
    assert.ok((await visitor.from('reference_foods').select('record').limit(1)).error); assert.ok((await visitor.rpc('search_reference_foods', {p_query: 'apple'})).error);
  });
});
