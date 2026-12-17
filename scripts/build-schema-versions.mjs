import{readFileSync,writeFileSync}from'node:fs';import{currentMigrations}from'./check-migrations.mjs';import{checkLedgerFiles}from'./lib/migration-ledger.mjs';
const result=checkLedgerFiles(currentMigrations()),file=new URL('../src/lib/health/schema-versions.json',import.meta.url),bytes=JSON.stringify(result.versions,null,2)+'\n';
if(process.argv.includes('--check')){if(readFileSync(file,'utf8')!==bytes)throw Error('Embedded migration versions stale');}else writeFileSync(file,bytes);
