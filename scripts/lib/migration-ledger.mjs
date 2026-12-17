// Split only top-level SQL statements; comments and quoted/function bodies
// cannot impersonate an executed ledger insert or transaction boundary.
export function statements(sql){
 const result=[];let current='',i=0;
 while(i<sql.length){
  if(sql.startsWith('--',i)){const end=sql.indexOf('\n',i);i=end<0?sql.length:end;current+=' ';continue;}
  if(sql.startsWith('/*',i)){let depth=1;i+=2;while(i<sql.length&&depth){if(sql.startsWith('/*',i)){depth++;i+=2;}else if(sql.startsWith('*/',i)){depth--;i+=2;}else i++;}if(depth)throw Error('Unclosed SQL comment');current+=' ';continue;}
  const char=sql[i];
  if(char==="'"||char==='"'){const start=i++;let closed=false;while(i<sql.length){if(sql[i]===char){i++;if(sql[i]===char){i++;continue;}closed=true;break;}i++;}if(!closed)throw Error('Unclosed SQL quote');current+=sql.slice(start,i);continue;}
  const dollar=sql.slice(i).match(/^\$(?:[A-Za-z_][A-Za-z_0-9]*)?\$/)?.[0];
  if(dollar){const end=sql.indexOf(dollar,i+dollar.length);if(end<0)throw Error('Unclosed SQL body');current+=sql.slice(i,end+dollar.length);i=end+dollar.length;continue;}
  if(char===';'){if(current.trim())result.push(current.trim());current='';i++;continue;}
  current+=char;i++;
 }
 if(current.trim())throw Error('Unterminated SQL statement');return result;
}
export function migrationIdentity(filename){const m=filename.match(/^(\d{4}[a-z]?)_([a-z0-9_]+)\.sql$/);if(!m)throw Error('Invalid migration filename: '+filename);return{version:m[1],name:m[2]};}
export function ledgerMigration(files){const matches=[...files].filter(([,sql])=>statements(sql).some(s=>/^create\s+table\s+public\.schema_ledger\s*\(/i.test(s)));if(matches.length!==1)throw Error('Exactly one schema ledger creation required');return matches[0][0];}
function inserts(sql){return statements(sql).filter(s=>/^insert\s+into\s+public\.schema_ledger\b/i.test(s));}
function literalRows(statement){const m=statement.match(/^insert\s+into\s+public\.schema_ledger\s*\(\s*version\s*,\s*name\s*\)\s*values\s*([\s\S]+)$/i);if(!m)throw Error('Ledger insert must have literal version/name rows');const rows=[];let rest=m[1];while(rest.trim()){const row=rest.match(/^\s*\(\s*'([0-9]{4}[a-z]?)'\s*,\s*'([a-z0-9_]+)'\s*\)\s*(,|$)/);if(!row)throw Error('Invalid literal ledger row');rows.push({version:row[1],name:row[2]});rest=rest.slice(row[0].length);if(row[3]===','&&!rest.trim())throw Error('Trailing ledger row comma');}return rows;}
function atomic(sql){
 const list=statements(sql);
 // Only bare outer BEGIN/final COMMIT are supported. Check leading control
 // keywords, not complete bare statements: WORK/TRANSACTION/AND CHAIN and
 // comments must never allow an intermediate transaction to end or restart.
 const control=/^(?:(?:begin|start|commit|end|rollback|abort|savepoint|release)\b|prepare\s+transaction\b|set\s+(?:transaction\b|session\s+characteristics\s+as\s+transaction\b))/i;
 if(!/^begin$/i.test(list[0])||!/^commit$/i.test(list.at(-1))||list.slice(1,-1).some(s=>control.test(s)))throw Error('Ledger must record inside one explicit transaction');
 return list;
}
export function checkLedgerFiles(files,base=new Map()){
 const versions=[...files.keys()].map(file=>migrationIdentity(file).version);if(new Set(versions).size!==versions.length)throw Error('Duplicate migration version');
 for(const[name,sql]of base)if(!files.has(name)||files.get(name)!==sql)throw Error('Historical migration modified/deleted: '+name);
 const ledger=ledgerMigration(files),boundary=migrationIdentity(ledger).version,expected=[...files.keys()].filter(f=>migrationIdentity(f).version<=boundary).sort().map(migrationIdentity);
 const seedStatements=atomic(files.get(ledger)),seed=inserts(files.get(ledger));if(seed.length!==1||seedStatements.at(-2)!==seed[0]||JSON.stringify(literalRows(seed[0]))!==JSON.stringify(expected))throw Error('Ledger literal seed must include every prior/current migration exactly once');
 for(const[file,sql]of files){const own=migrationIdentity(file);if(file===ledger)continue;if(!base.has(file)&&base.size&&own.version<boundary)throw Error('New migration must be renumbered after ledger: '+file);if(own.version<=boundary)continue;const list=atomic(sql),record=inserts(sql);if(record.length!==1||list.at(-2)!==record[0]||JSON.stringify(literalRows(record[0]))!==JSON.stringify([own]))throw Error('Migration needs its exact final ledger insert: '+file);}
 return{ledger,versions:[...files.keys()].sort().map(file=>migrationIdentity(file).version)};
}
