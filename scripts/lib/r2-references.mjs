import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

// Reuse inventory classification, including reservations under live draft prefixes.
export function referencedPathsSql() {
 const sql=readFileSync(new URL('../r2-inventory.sql',import.meta.url),'utf8');
 const start=sql.indexOf('with meals as'),end=sql.indexOf(', objects as materialized');
 assert.ok(start>=0&&end>start,'Inventory references CTE missing');
 return sql.slice(start,end)+` select distinct path from reference_index
 where path in (select jsonb_array_elements_text(:'paths'::jsonb))
 union select path from jsonb_array_elements_text(:'paths'::jsonb) as selected(path)
 join drafts d on d.live and split_part(path,'/',1)||'/'||split_part(path,'/',2)=d.prefix;`;
}
