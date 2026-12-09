import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {parseDisplayName,storedDisplayName,saveMyDisplayName} from '../src/lib/social/display-name.ts';
// Explicit policy, not all Cf: joiners, variation selectors and ordinary
// international scripts remain valid. The DB cannot represent U+0000 at all.
const additions=[0x061c,0x200e,0x200f,0x202a,0x202b,0x202c,0x202d,0x202e,0x2066,0x2067,0x2068,0x2069,0x2028,0x2029];
for(const point of additions)test(`internal U+${point.toString(16).toUpperCase().padStart(4,'0')} is rejected without sanitizing or RPC`,async()=>{
 const value='A'+String.fromCodePoint(point)+'B';let calls=0;
 assert.deepEqual(parseDisplayName(value),{ok:false});assert.equal(storedDisplayName(value),false);
 assert.deepEqual(await saveMyDisplayName({rpc:async()=>{calls++;}},value),{ok:false,reason:'invalid'});assert.equal(calls,0);
});
test('all original internal C0/DEL/C1 controls remain rejected',()=>{
 for(const point of [...Array.from({length:32},(_,i)=>i),...Array.from({length:33},(_,i)=>i+0x7f)])assert.deepEqual(parseDisplayName('A'+String.fromCodePoint(point)+'B'),{ok:false});
});
test('joiners, Arabic/Hebrew/Japanese, combining marks and emoji preserve exact submitted text',()=>{
 for(const value of ['می\u200cروم','علي','דוד','田中 太郎','e\u0301','👩\u200d🍳','✈\ufe0f','A\u200cB','A\u200dB']){
  assert.deepEqual(parseDisplayName(' '+value+' '),{ok:true,value});assert.equal(storedDisplayName(value),true);
 }
});
test('eighty/81 boundary counts code points for supplementary, joined and combining names',()=>{
 for(const value of ['𠮷'.repeat(80),'e\u0301'.repeat(40),'👩\u200d🍳'.repeat(26)+'田中','ع\u200c'.repeat(40)]){
  assert.equal([...value].length,80);assert.deepEqual(parseDisplayName(value),{ok:true,value});assert.deepEqual(parseDisplayName(value+'A'),{ok:false});
 }
});
test('existing trim/clear semantics run before separator validation',()=>{
 assert.deepEqual(parseDisplayName('\u2028　田中　\u2029'),{ok:true,value:'田中'});
 assert.deepEqual(parseDisplayName(' \u2028\u2029 '),{ok:true,value:null});
 assert.deepEqual(parseDisplayName(null),{ok:true,value:null});assert.equal(storedDisplayName('A\u2028'),false);
});
test('unexpected stored forbidden text fails closed instead of being removed or accepted',async()=>{
 const result=await saveMyDisplayName({rpc:async()=>({data:{display_name:'A\u2066B'},error:null})},'Valid name');
 assert.deepEqual(result,{ok:false,reason:'unavailable'});
});
test('actual SQL constraint source lists exactly the approved set, not a blanket Unicode category',()=>{
 const sql=readFileSync(new URL('../supabase/migrations/0112_profile_display_names.sql',import.meta.url),'utf8');
 const clause=sql.match(/add constraint profiles_display_name_valid check \(([\s\S]*?)\n\);/)?.[1];assert.ok(clause);
 assert.match(clause,/char_length\(display_name\) between 1 and 80/);
 const characterClass=clause.match(/display_name collate "C" !~ U&'\[([^']+)\]'/)?.[1];assert.ok(characterClass);
 const actual=new Set();let cursor=0;
 const token=/\\([0-9a-f]{4})(?:-\\([0-9a-f]{4}))?/gy;
 while(cursor<characterClass.length){token.lastIndex=cursor;const match=token.exec(characterClass);assert.ok(match,'Every SQL class token must be recognized');const from=parseInt(match[1],16),to=parseInt(match[2]??match[1],16);for(let point=from;point<=to;point++)actual.add(point);cursor=token.lastIndex;}
 const expected=new Set([...Array.from({length:31},(_,i)=>i+1),...Array.from({length:33},(_,i)=>i+0x7f),...additions]);
 assert.deepEqual([...actual].sort((a,b)=>a-b),[...expected].sort((a,b)=>a-b));
 for(const point of [0x200c,0x200d,0x0627,0x05d0,0x7530,0x0301,0xfe0f,0x1f469])assert.equal(actual.has(point),false);
 // Source-level set parity only. Actual PostgreSQL constraint semantics await
 // the separately selected narrow SQL proof; this does not execute SQL.
});
