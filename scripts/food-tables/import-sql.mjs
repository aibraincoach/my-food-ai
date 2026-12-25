// Writes the SQL that loads foods.jsonl (from build.py) into public.reference_foods. It connects to nothing:
//   node scripts/food-tables/import-sql.mjs foods.jsonl > import.sql
// One transaction: each table in the file is replaced as a whole, so a food its publisher dropped goes too.
import {createReadStream} from 'node:fs';
import {createInterface} from 'node:readline';
import {pathToFileURL} from 'node:url';

const TABLES = ['usda-foundation', 'usda-fndds', 'usda-sr', 'uk', 'canada'];
const text = value => value.replaceAll('\\', '\\\\').replaceAll('\t', '\\t').replaceAll('\n', '\\n').replaceAll('\r', '\\r');

export function copyLine(food) {
  if (!TABLES.includes(food.table)) throw Error(`Unknown table ${food.table}`);
  const other = Array.isArray(food.other_names) ? food.other_names.join('; ') : food.other_names;
  return [food.table, food.record, food.release, food.name, other, food.food_group, JSON.stringify(food.nutrients), JSON.stringify(food.marks),
    JSON.stringify(food.portions), food.sha256].map(value => value == null || value === '' ? '\\N' : text(String(value))).join('\t');
}

export async function* importSql(lines) {
  yield "begin;\nset local lock_timeout = '2s';\nset local statement_timeout = '60s';\ncreate temp table incoming (like public.reference_foods including defaults) on commit drop;\nalter table incoming drop column words;\ncopy incoming (food_table, record, release, name, other_names, food_group, nutrients, marks, portions, record_sha256) from stdin;\n";
  let count = 0;
  for await (const line of lines) if (line) { yield copyLine(JSON.parse(line)) + '\n'; count++; }
  if (!count) throw Error('No foods in the file');
  const columns = 'food_table, record, release, name, other_names, food_group, nutrients, marks, portions, record_sha256';
  yield `\\.\ndelete from public.reference_foods f using (select distinct food_table from incoming) t where f.food_table = t.food_table;\ninsert into public.reference_foods (${columns}) select ${columns} from incoming;\ncommit;\nanalyze public.reference_foods;\nselect food_table, release, count(*) from public.reference_foods group by 1, 2 order by 1;\n`;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  if (!process.argv[2]) throw Error('Name the foods.jsonl file.');
  for await (const part of importSql(createInterface({input: createReadStream(process.argv[2]), crlfDelay: Infinity}))) if (!process.stdout.write(part)) await new Promise(done => process.stdout.once('drain', done));
}
