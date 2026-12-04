import fs from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';
// Pin the migration dependency contract. The disposable numeric replay
// separately exercises PostgreSQL, absent callees and all function bodies.
const sql=fs.readFileSync(new URL('../supabase/migrations/0092_remove_food_photo.sql',import.meta.url),'utf8');
const guard=sql.match(/do \$\$ begin([\s\S]*?)end \$\$;/)[1];
const removed='public.persist_removed_rebuild(uuid,uuid,uuid[],uuid[],uuid[],jsonb,text)';
const correction='public.persist_photo_correction(uuid,uuid,uuid[],jsonb,text,jsonb)';
test('0092 requires both existing text callees, independently of structured overload presence',()=>{
 assert.ok(guard.includes("'b1c54dc69e6edfbf9db7b4de75f117d0'"),'owner body drift guard stays');
 assert.ok(guard.includes("to_regprocedure('"+removed+"') is null"));
 assert.ok(guard.includes("to_regprocedure('"+correction+"') is null"));
 assert.ok(!guard.includes('jsonb,jsonb)'),'structured overload presence is supported');
});
