import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {effectiveFunctions} from './fixtures/sql-functions.mjs';
const retired=/\b(?:composer_drink_readings|publish_photo_drink_operation|publish_composer_drinks|correct_composer_drinks)\b/;
test('effective SQL has neither retired photo-drink functions nor surviving callers',()=>{
 const functions=[...effectiveFunctions(new URL('../supabase/migrations/',import.meta.url).pathname).values()];
 assert.ok(functions.some(row=>row.name==='publish_drink_operation'),'active tile publisher remains');
 for(const row of functions){assert.doesNotMatch(row.name,retired,row.key);assert.doesNotMatch(row.body,retired,row.key+' in '+row.file);}
});
test('app source does not call retired photo-drink objects or the unused bubble helper',()=>{
 const root=new URL('../src/',import.meta.url);
 const visit=dir=>{for(const entry of fs.readdirSync(dir,{withFileTypes:true})){const file=new URL(entry.name+(entry.isDirectory()?'/':''),dir);if(entry.isDirectory())visit(file);else if(/\.(ts|tsx)$/.test(entry.name)){const source=fs.readFileSync(file,'utf8');assert.doesNotMatch(source,retired,file.pathname);assert.doesNotMatch(source,/\bbubbleClass\b/,file.pathname);}}};visit(root);
});
