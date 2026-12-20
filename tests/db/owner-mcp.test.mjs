import test from'node:test';import assert from'node:assert/strict';import{readFileSync}from'node:fs';import{spawnSync}from'node:child_process';
import {OWNER_TABLES,REFUSED_TABLES,REFUSED_COLUMNS,isSecretColumn} from '../../src/lib/agents/owner-tables.ts';
function run(url,input){const r=spawnSync('psql',['-XqAt','--dbname',url,'-v','ON_ERROR_STOP=1'],{input,encoding:'utf8',timeout:30000,env:{PATH:process.env.PATH,PGPASSFILE:'/dev/null',PGCONNECT_TIMEOUT:'3'}});assert.ifError(r.error);return r;}
test('owner MCP SQL readers, audit rows, secret hiding and catalog allowlist',{timeout:30000},()=>{
 const url=process.env.TEST_SQL_DATABASE_URL;assert.equal(process.env.MFA_TEST_DISPOSABLE,'1');assert.ok(url&&['127.0.0.1','localhost','[::1]'].includes(new URL(url).hostname));
 const fixture=run(url,readFileSync(new URL('../fixtures/owner-mcp.sql',import.meta.url),'utf8'));assert.equal(fixture.status,0,fixture.stderr);
 const columns=JSON.parse(run(url,"select coalesce(json_agg(json_build_object('table',table_name,'column',column_name)),'[]')from information_schema.columns where table_schema='public'").stdout);
 const tables=JSON.parse(run(url,"select coalesce(json_agg(table_name),'[]')from information_schema.tables where table_schema='public'and table_type='BASE TABLE'").stdout);
 const allowed=new Map(OWNER_TABLES.map(entry=>[entry.table,new Set(entry.columns)]));
 // Kept historical table closed by 0176: present in the database, absent from
 // the app allowlist and from both SQL owner maps.
 const keptClosed=['composer_drink_readings'];
 for(const table of tables)assert.ok(allowed.has(table)||REFUSED_TABLES.includes(table)||keptClosed.includes(table),'table on neither the allowed nor the refused list: '+table);
 for(const table of keptClosed){
  assert.equal(allowed.has(table),false,'kept closed table is also allowed: '+table);
  assert.equal(REFUSED_TABLES.includes(table),false,'kept closed table is also in the app refused list: '+table);
 }
 for(const table of REFUSED_TABLES)assert.equal(allowed.has(table),false,'refused table is also allowed: '+table);
 for(const [table,cols]of allowed){
  const dbCols=new Set(columns.filter(column=>column.table===table).map(column=>column.column));
  assert.ok(dbCols.size>0,'allowed table missing in database: '+table);
  for(const column of cols){
   assert.ok(dbCols.has(column),`allowed column missing in database: ${table}.${column}`);
   assert.equal(isSecretColumn(column),false,`secret-named column allowed: ${table}.${column}`);
  }
  for(const column of dbCols)if(!cols.has(column)&&!REFUSED_COLUMNS.includes(table+'.'+column))assert.ok(isSecretColumn(column),`non-secret column on neither allowed nor refused list: ${table}.${column}`);
 }
 const names=OWNER_TABLES.map(entry=>"'"+entry.table+"'").join(',');
 const sqlMaps=JSON.parse(run(url,`select jsonb_build_object('columns',(select jsonb_object_agg(t,public.owner_mcp_table_columns(t))from unnest(array[${names}])t),'order',(select jsonb_object_agg(t,public.owner_mcp_table_order(t))from unnest(array[${names}])t))`).stdout);
 for(const entry of OWNER_TABLES){
  assert.deepEqual(sqlMaps.columns[entry.table],entry.columns,'SQL allowlist columns differ for '+entry.table);
  assert.deepEqual(sqlMaps.order[entry.table],entry.orderBy,'SQL order key differs for '+entry.table);
  for(const column of sqlMaps.columns[entry.table])assert.equal(isSecretColumn(column),false,`SQL allowlist has secret column ${entry.table}.${column}`);
 }
 for(const table of REFUSED_TABLES)assert.equal(sqlMaps.columns[table],undefined,'refused table has a SQL column allowlist: '+table);
 for(const table of keptClosed)assert.equal(run(url,`select public.owner_mcp_table_columns('${table}') is null and public.owner_mcp_table_order('${table}') is null`).stdout.trim(),'t','kept closed table has a SQL owner allowlist: '+table);
});
