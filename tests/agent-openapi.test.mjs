import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const moduleUrl=new URL('../src/lib/agents/openapi.ts',import.meta.url);
const load=()=>import(moduleUrl);
test('public agent schema has four real operations and header-only bearer security',async()=>{
 const {agentOpenApi}=await load();const doc=agentOpenApi('https://example.test');
 assert.equal(doc.openapi,'3.1.0');assert.deepEqual(doc.servers,[{url:'https://example.test'}]);
 assert.deepEqual(Object.keys(doc.paths).sort(),['/api/agent/meals','/api/agent/meals/{id}']);
 assert.deepEqual(doc.components.securitySchemes.bearer,{type:'http',scheme:'bearer'});
 assert.deepEqual(doc.security,[{bearer:[]}]);
 assert.deepEqual(Object.values(doc.paths).flatMap(path=>Object.values(path).map(op=>op.operationId)).sort(),['correct_meal','get_meal','list_meals','log_meal']);
 assert.ok(!JSON.stringify(doc).includes('mfa_live_'));assert.ok(!JSON.stringify(doc).includes('example.com'));
});
test('schema uses the runtime tool fields and limits, splitting path, query and JSON body',async()=>{
 const {agentOpenApi}=await load();const {AGENT_TOOLS}=await import('../src/lib/agents/mcp-tools.ts');const doc=agentOpenApi('http://127.0.0.1:3000');
 const schemas=new Map(AGENT_TOOLS.map(tool=>[tool.name,tool.inputSchema]));
 assert.deepEqual(doc.paths['/api/agent/meals'].post.requestBody.content['application/json'].schema,schemas.get('log_meal'));
 assert.deepEqual(Object.fromEntries(doc.paths['/api/agent/meals'].get.parameters.map(p=>[p.name,p.schema])),schemas.get('list_meals').properties);
 const correct=doc.paths['/api/agent/meals/{id}'].post;
 assert.equal(correct.parameters[0].in,'path');assert.equal(correct.parameters[0].required,true);assert.deepEqual(correct.parameters[0].schema,schemas.get('correct_meal').properties.id);
 assert.deepEqual(correct.requestBody.content['application/json'].schema.properties,{text:schemas.get('correct_meal').properties.text});assert.deepEqual(correct.requestBody.content['application/json'].schema.required,['text']);
});
test('schema error statuses and success statuses equal the HTTP operation contract',async()=>{
 const {agentOpenApi}=await load();const {AGENT_HTTP}=await import('../src/lib/agents/ops.ts');const doc=agentOpenApi('https://example.test');
 for(const [name,contract]of Object.entries(AGENT_HTTP)){
  const op=doc.paths[contract.path][contract.method];assert.equal(op.operationId,name);
  assert.deepEqual(Object.keys(op.responses).map(Number).sort((a,b)=>a-b),[contract.status,...contract.errors].sort((a,b)=>a-b));
  assert.equal(fs.existsSync(new URL('../src/app'+contract.path.replace('{id}','[id]')+'/route.ts',import.meta.url)),true);
 }
});
test('schema rejects non-origin server addresses and never includes query tokens',async()=>{
 const {agentOpenApi}=await load();for(const value of ['file:///tmp/schema','https://user:password@example.test','https://example.test/path','https://example.test/?token=private'])assert.throws(()=>agentOpenApi(value));
});
test('documented list boundaries match actual operation rejections before any data read',async()=>{
 const {agentOpenApi}=await load();const {listMeals,mealInput}=await import('../src/lib/agents/ops.ts');const doc=agentOpenApi('https://example.test');
 const limit=doc.paths['/api/agent/meals'].get.parameters.find(p=>p.name==='limit').schema;
 const never={from(){throw Error('Unexpected database read');}};
 for(const value of [limit.minimum-1,limit.maximum+1,1.5])await assert.rejects(()=>listMeals({userId:'owner',tokenId:'token'},{limit:value},never),error=>error.status===400);
 const caption=doc.paths['/api/agent/meals'].post.requestBody.content['application/json'].schema.properties.caption;
 assert.throws(()=>mealInput({caption:'x'.repeat(caption.maxLength+1)}),error=>error.status===400);
});
test('public schema handler creates no database, model, auth or token request',async()=>{
 const original=globalThis.fetch;let calls=0;globalThis.fetch=async()=>{calls++;throw Error('Unexpected network');};
 try{
  const {GET}=await import('../src/app/api/agent/openapi.json/route.ts');const response=GET(new Request('https://schema.test/api/agent/openapi.json?token=private'));
  assert.equal(response.status,200);const doc=await response.json();assert.deepEqual(doc.servers,[{url:'https://schema.test'}]);assert.equal(JSON.stringify(doc).includes('private'),false);assert.equal(calls,0);
 }finally{globalThis.fetch=original;}
});
