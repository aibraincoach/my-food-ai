import test from 'node:test';import assert from 'node:assert/strict';import {readReportBody} from '../src/lib/reports/body.ts';
test('body reader accepts bounded UTF8 and refuses malformed JSON/UTF8 and oversized content',async()=>{
 assert.deepEqual(await readReportBody(new Request('https://example.invalid',{method:'POST',body:'{"note":"🍷"}'})),{note:'🍷'});
 await assert.rejects(readReportBody(new Request('https://example.invalid',{method:'POST',body:'{'})),SyntaxError);
 await assert.rejects(readReportBody(new Request('https://example.invalid',{method:'POST',body:new Uint8Array([0xff])})),TypeError);
 await assert.rejects(readReportBody(new Request('https://example.invalid',{method:'POST',body:'x'.repeat(4097)})),RangeError);
});
test('oversized streamed body is cancelled before reading further chunks',async()=>{
 let cancelled=false;const body=new ReadableStream({start(c){c.enqueue(new Uint8Array(4097));},cancel(){cancelled=true;}});
 await assert.rejects(readReportBody(new Request('https://example.invalid',{method:'POST',body,duplex:'half'})),RangeError);assert.equal(cancelled,true);
});
