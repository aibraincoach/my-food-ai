import {AGENT_LIMITS,AGENT_ERROR_STATUS,AGENT_SUCCESS} from '../src/lib/agents/contract.ts';
import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
import test from 'node:test';
import ts from 'typescript';
import {AGENT_TOOLS} from '../src/lib/agents/mcp-tools.ts';
import en from '../messages/en.json' with {type:'json'};
const read=path=>readFileSync(new URL(path,import.meta.url),'utf8');
const guide=()=>read('../docs/agents.md');
const apiFiles=readdirSync(new URL('../src/app/api/agent/',import.meta.url),{recursive:true}).filter(path=>path.endsWith('route.ts')).map(path=>'../src/app/api/agent/'+path);
const sources=['../src/lib/agents/tokens.ts','../src/lib/agents/ops.ts','../src/lib/agents/request-body.ts','../src/lib/agents/mcp.ts','../src/app/mcp/route.ts',...apiFiles];
const codes=path=>[...read(path).matchAll(/["'](route_[a-z0-9]+)["']/g)].map(match=>match[1]);
function withoutDescriptions(value){if(Array.isArray(value))return value.map(withoutDescriptions);if(value&&typeof value==='object')return Object.fromEntries(Object.entries(value).filter(([key])=>key!=='description').map(([key,item])=>[key,withoutDescriptions(item)]));return value;}
const jsonBlock=(text,kind)=>{const match=text.match(new RegExp('^```json '+kind+'\\n([\\s\\S]*?)\\n```$','m'));assert.ok(match,`Missing ${kind} block`);return JSON.parse(match[1]);};
const section=(text,name)=>{const headings=[...text.matchAll(/^## (.+)$/gm)],at=headings.findIndex(h=>h[1]===name);assert.ok(at>=0,`Missing reference section: ${name}`);return text.slice(headings[at].index+(headings[at][0].length),headings[at+1]?.index??text.length);};
function literals(node,predicate){const found=[];function visit(n){if(predicate(n))found.push(n);ts.forEachChild(n,visit);}visit(node);return found;}
function statuses(node){if(!node)return[AGENT_ERROR_STATUS.invalid];if(ts.isPropertyAccessExpression(node)&&ts.isIdentifier(node.expression)&&node.expression.text==='AGENT_ERROR_STATUS'){assert.ok(Object.hasOwn(AGENT_ERROR_STATUS,node.name.text));return[AGENT_ERROR_STATUS[node.name.text]];}if(ts.isNumericLiteral(node))return[Number(node.text)];if(ts.isConditionalExpression(node))return[...statuses(node.whenTrue),...statuses(node.whenFalse)];throw Error('Unrecognized error status expression: '+node.getText());}
test('public guide names the deployed endpoint and contains no token-shaped secret, even partial',()=>{
 assert.ok(guide().includes('https://my-food-ai-ten.vercel.app/mcp'));
 assert.ok(guide().includes('Authorization: Bearer <token>'));
 assert.doesNotMatch(guide(),/mfa_live_[A-Za-z0-9]{8,}/);
});
test('each guide input schema agrees with the exact supported tool set and every input constraint',()=>{
 const text=guide();
 // A schema section is a tool section; reject stale tools as well as missing ones.
 const sections=[...text.matchAll(/^## (.+)$/gm)].map(match=>match[1]).filter(name=>section(text,name).includes('```json schema\n'));
 assert.deepEqual(sections.sort(),AGENT_TOOLS.map(tool=>tool.name).sort());
 for(const tool of AGENT_TOOLS){
  const body=section(text,tool.name);
  assert.deepEqual(jsonBlock(body,'schema'),withoutDescriptions(tool.inputSchema));
  assert.ok(body.includes('Output:'),`Missing output: ${tool.name}`);
 }
});
test('guide documents every agent service, MCP and HTTP route error with its current English text',()=>{
 const errors=jsonBlock(section(guide(),'Errors'),'errors');
 for(const path of sources)for(const code of codes(path)){
  const row=errors.find(row=>row.message_code===code);
  assert.ok(row,`Missing error code ${code} from ${path}`);
  assert.equal(row.message,en.api[code]);
 }
});
test('documented AgentError statuses follow constructor expressions, including conditional statuses',()=>{
 const errors=jsonBlock(section(guide(),'Errors'),'errors');
 for(const path of sources){
  const ast=ts.createSourceFile(path,read(path),ts.ScriptTarget.Latest,true);
  for(const node of literals(ast,node=>ts.isNewExpression(node)&&node.expression.getText(ast)==='AgentError')){
   const [message,status]=node.arguments??[];
   const branches=ts.isConditionalExpression(message)&&status&&ts.isConditionalExpression(status)&&message.condition.getText(ast)===status.condition.getText(ast)?[[message.whenTrue,status.whenTrue],[message.whenFalse,status.whenFalse]]:[[message,status]];
   for(const [branch,statusBranch] of branches)for(const code of literals(branch,ts.isStringLiteral).map(node=>node.text).filter(text=>text.startsWith('route_'))){
    const row=errors.find(row=>row.message_code===code);assert.ok(row,code);
    for(const expected of statuses(statusBranch))assert.ok(row.statuses.includes(expected),`${code} missing status ${expected}`);
   }
  }
 }
});
test('guide distinguishes JSON-RPC protocol errors, tool failures and transport errors',()=>{
 const errors=jsonBlock(section(guide(),'Errors'),'errors'),route=read('../src/app/mcp/route.ts');
 for(const match of route.matchAll(/(?:rpcError\([^,]+,\s*|code:\s*)(-\d+)[\s\S]*?machineMessage\("(route_[a-z0-9]+)"\)/g)){
  const row=errors.find(row=>row.message_code===match[2]);assert.equal(row.rpcCode,Number(match[1]));assert.ok(row.statuses.includes(200));
 }
 const text=section(guide(),'Errors');
 for(const phrase of ['isError: true','HTTP 200','JSON-RPC error','plain text','message_code'])assert.ok(text.includes(phrase),phrase);
});
test('guide tracks numeric and semantic limits outside input schemas',()=>{
 const text=section(guide(),'Limits'),tokens=read('../src/lib/agents/tokens.ts'),body=read('../src/lib/agents/request-body.ts');
 const rate=AGENT_LIMITS.callsPerMinute;assert.ok(tokens.includes('p_limit: AGENT_LIMITS.callsPerMinute'));
 const name=Number(tokens.match(/name.trim\(\)\]\.length\s*>\s*(\d+)/)[1]);
 const bytes=AGENT_LIMITS.bodyBytes;assert.ok(body.includes('maxBytes = AGENT_LIMITS.bodyBytes'));
 for(const phrase of [`${rate} calls per minute per token`,'Each MCP batch entry counts',`${name} Unicode characters`,`${bytes} bytes`,'past','time-zone offset','NUL'])assert.ok(text.includes(phrase),phrase);
});
test('guide HTTP routes and unsupported operations agree with current public surface',()=>{
 const text=section(guide(),'HTTP API');
 for(const path of apiFiles){
  const route='/api/agent/'+path.split('/api/agent/')[1].replace(/\/route.ts$/,'').replace('[id]','<id>');
  for(const method of [...read(path).matchAll(/export (?:async )?function (\w+)\(/g)].map(match=>match[1]))assert.ok(text.includes(`${method} ${route}`),`${method} ${route}`);
 }
 const limits=section(guide(),'Ownership and unsupported operations');
 for(const phrase of ['delete meals',"other people's meals",'read-only tokens'])assert.ok(limits.includes(phrase),phrase);
 assert.ok(guide().includes('GET /mcp returns 405'));
});
test('every tool example equals the normalized request and response captured from the real local MCP route',()=>{
 const examples=JSON.parse(read('../tests/fixtures/agent-guide-examples.json'));
 assert.deepEqual(examples.map(row=>row.request.params.name).sort(),AGENT_TOOLS.map(tool=>tool.name).sort());
 for(const sample of examples){
  const body=section(guide(),sample.request.params.name);
  assert.deepEqual(jsonBlock(body,'request'),sample.request);
  assert.deepEqual(jsonBlock(body,'response'),sample.response);
  assert.equal(sample.response.jsonrpc,'2.0');assert.ok(!sample.response.result.isError);
  const result=JSON.parse(sample.response.result.content[0].text);
  assert.ok(result&&typeof result==='object');
 }
 assert.doesNotMatch(JSON.stringify(examples),/mfa_live_[A-Za-z0-9]{8,}/);
});
test('the reference tracks protocol version, every implemented method, and response statuses',()=>{
 const route=read('../src/lib/agents/mcp.ts')+'\n'+read('../src/app/mcp/route.ts'),connection=section(guide(),'Connection');
 const version=route.match(/protocolVersion:\s*'([^']+)'/);assert.ok(version);assert.ok(connection.includes(version[1]));
 for(const match of route.matchAll(/case\s+'([^']+)'/g))assert.ok(connection.includes(match[1]),'Missing MCP method '+match[1]);
 const deletion=route.slice(route.indexOf('export async function DELETE'));
 const deleteStatus=deletion.match(/status:\s*(\d+)/);assert.ok(deleteStatus);assert.ok(connection.includes('DELETE /mcp returns\n'+deleteStatus[1])||connection.includes('DELETE /mcp returns '+deleteStatus[1]));
 const notificationStatus=route.match(/if \(!responses.length\)[^\n]*status:\s*(\d+)/);assert.ok(notificationStatus);assert.ok(connection.includes('Notifications return '+notificationStatus[1]));
 const http=section(guide(),'HTTP API');
 for(const status of Object.values(AGENT_SUCCESS))assert.ok(http.includes('HTTP '+status));
 for(const path of apiFiles)for(const match of read(path).matchAll(/status:\s*(\d+)/g))assert.ok(http.includes('HTTP '+match[1]),path+' undocumented status '+match[1]);
});
test('guide documents the three supported access combinations and the drawn creation picker',()=>{
 const text=guide(),ja=read('../docs/agents.ja.md');for(const phrase of ['Read-write key with a Bearer header','Read-only key with a Bearer header','Read-only key in an address','/agent/<key>/meals','403','Treat an address key as a password','Revoke either kind','30 days','/mcp/k/<key>'])assert.ok(text.includes(phrase),phrase);
 for(const phrase of ['読み書きキー','読み取り専用キー','Bearer','/agent/<key>/meals','403','パスワード','無効化'])assert.ok(ja.includes(phrase),phrase);assert.equal(text.includes('There are no read-only tokens.'),false);
});
test('new access-mode errors are explicitly documented with their existing EN/JA catalog entries and statuses',()=>{
 const rows=jsonBlock(section(guide(),'Errors'),'errors');for(const [code,status]of [['agentReadOnly',403],['agentAddressReadOnly',403],['agentModeInvalid',400]]){const row=rows.find(row=>row.message_code===code);assert.ok(row,code);assert.equal(row.message,en.api[code]);assert.deepEqual(row.statuses,[status]);}
});
