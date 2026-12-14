import test from 'node:test';
import assert from 'node:assert/strict';
import {psqlRead} from '../scripts/lib/psql-read.mjs';
test('read-only SQL transports the password through child environment, never argv',()=>{
 const before=process.env.SUPABASE_DB_URL;process.env.SUPABASE_DB_URL='postgres://reader:private-password@localhost:5432/postgres?sslmode=disable';
 try{
  const actual=psqlRead('select 1;',{execute(command,args,options){
   assert.equal(command,'psql');assert.equal(args[args.indexOf('-F')+1],'\t');assert.ok(args.every(a=>!a.includes('private-password')&&!a.includes('postgres://')));
   assert.equal(options.env.PGPASSWORD,'private-password');assert.equal(options.input,'select 1;');assert.match(options.env.PGOPTIONS,/read_only=on/);return'1\n';
  }});assert.equal(actual,'1\n');
  assert.throws(()=>psqlRead('select 1;',{execute(){throw Object.assign(Error('private-password'),{status:2});}}),error=>!error.message.includes('private-password'));
 }finally{if(before===undefined)delete process.env.SUPABASE_DB_URL;else process.env.SUPABASE_DB_URL=before;}
});
