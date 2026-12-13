// Round 51 (#1450): our own OAuth 2.1 layer for ChatGPT over agent tokens.
// Database rules (single use, expiry, rotation, revocation) are proven in
// tests/oauth-round51-db.test.mjs; this file covers the HTTP-free logic.
import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import * as metadata from '../src/lib/oauth/metadata.ts';
import {fetchOAuthClient} from '../src/lib/oauth/client.ts';
import {checkAuthorizeRequest,exchangeToken,revokeOAuthToken,s256,authorizationRedirect} from '../src/lib/oauth/service.ts';
import * as tokens from '../src/lib/agents/tokens.ts';
import {toolAllowed} from '../src/lib/agents/mcp.ts';

const CLIENT='https://chatgpt.com/oauth/client.json',REDIRECT='https://chatgpt.com/connector_platform_oauth_redirect';
const verifier='v'.repeat(43),challenge=createHash('sha256').update(verifier).digest('base64url');
const clientFetch=(document={client_id:CLIENT,client_name:'ChatGPT',redirect_uris:[REDIRECT]},status=200)=>async()=>new Response(JSON.stringify(document),{status});
const params=(over={})=>new URLSearchParams({client_id:CLIENT,redirect_uri:REDIRECT,response_type:'code',code_challenge:challenge,code_challenge_method:'S256',
  scope:'meals:read_add',resource:metadata.MCP_RESOURCE,state:'opaque-state',...over});

test('discovery: protected resource names /mcp, our issuer and the one scope (RFC 9728)',()=>{
  assert.deepEqual(metadata.protectedResourceMetadata(),{resource:metadata.MCP_RESOURCE,authorization_servers:[metadata.OAUTH_ISSUER],scopes_supported:['meals:read_add'],bearer_methods_supported:['header']});
  assert.ok(metadata.MCP_RESOURCE.endsWith('/mcp'));
});
test('discovery: authorization server metadata has what ChatGPT requires (RFC 8414, 9207, CIMD)',()=>{
  const m=metadata.authorizationServerMetadata();
  assert.equal(m.issuer,metadata.OAUTH_ISSUER);
  assert.deepEqual(m.code_challenge_methods_supported,['S256']);
  assert.deepEqual(m.response_types_supported,['code']);
  assert.deepEqual(m.grant_types_supported,['authorization_code','refresh_token']);
  assert.deepEqual(m.token_endpoint_auth_methods_supported,['none']);
  assert.equal(m.authorization_response_iss_parameter_supported,true);
  assert.equal(m.client_id_metadata_document_supported,true);
  assert.equal(Object.hasOwn(m,'registration_endpoint'),false,'CIMD only; DCR is deprecated in MCP 2026-07-28');
  for(const key of ['authorization_endpoint','token_endpoint','revocation_endpoint'])assert.ok(m[key].startsWith(metadata.OAUTH_ISSUER+'/oauth/'));
});
test('a 401 on /mcp points to the resource metadata; a 403 asks for the scope (RFC 6750)',()=>{
  assert.equal(metadata.mcpChallenge(),`Bearer resource_metadata="${metadata.PROTECTED_RESOURCE_METADATA_URL}", scope="meals:read_add"`);
  assert.equal(metadata.mcpChallenge(true),`Bearer error="invalid_token", resource_metadata="${metadata.PROTECTED_RESOURCE_METADATA_URL}", scope="meals:read_add"`);
  assert.match(metadata.mcpScopeChallenge(),/^Bearer error="insufficient_scope", resource_metadata="[^"]+", scope="meals:read_add"$/);
});
test('refresh tokens and codes are redacted like access tokens',()=>{
  for(const secret of ['mfa_oauth_','mfa_refresh_','mfa_code_'].map(prefix=>prefix+'Z'.repeat(32)))
    assert.equal(tokens.redactAgentSecrets('before '+secret+' after'),'before [redacted] after');
});
test('a client document that declares more than 32 KB is refused unread',async()=>{
  await assert.rejects(fetchOAuthClient(CLIENT,async()=>new Response('{}',{headers:{'content-length':'40000'}})),/too large/);
});

test('client: only ChatGPT metadata documents, and only one that names itself',async()=>{
  for(const id of ['https://evil.example/client.json','http://chatgpt.com/oauth/client.json','https://chatgpt.com.evil/oauth/client.json','https://chatgpt.com/oauth/../x/client.json',null])
    await assert.rejects(fetchOAuthClient(id,()=>assert.fail('fetched '+id)));
  await assert.rejects(fetchOAuthClient(CLIENT,clientFetch({client_id:'https://chatgpt.com/oauth/other/client.json',redirect_uris:[REDIRECT]})));
  await assert.rejects(fetchOAuthClient(CLIENT,clientFetch({client_id:CLIENT,redirect_uris:['http://chatgpt.com/x']})),'no https redirect');
  await assert.rejects(fetchOAuthClient(CLIENT,clientFetch(undefined,404)));
  assert.deepEqual(await fetchOAuthClient(CLIENT,clientFetch()),{clientId:CLIENT,clientName:'ChatGPT',redirectUris:[REDIRECT]});
  assert.equal((await fetchOAuthClient('https://chatgpt.com/oauth/cb_123/client.json',clientFetch({client_id:'https://chatgpt.com/oauth/cb_123/client.json',redirect_uris:[REDIRECT]}))).clientName,'ChatGPT');
});

test('authorize: a valid request passes state through unchanged',async()=>{
  const check=await checkAuthorizeRequest(params(),clientFetch());
  assert.equal(check.ok,true);assert.equal(check.request.state,'opaque-state');assert.equal(check.request.codeChallenge,challenge);
});
test('authorize: a wrong redirect URI or unknown client is never redirected to',async()=>{
  for(const redirect of ['https://chatgpt.com/connector_platform_oauth_redirect/','https://evil.example/cb','https://chatgpt.com/connector_platform_oauth_redirect?x=1']){
    const check=await checkAuthorizeRequest(params({redirect_uri:redirect}),clientFetch());
    assert.deepEqual(check,{ok:false,redirect:null,error:'invalid_redirect_uri'});
  }
  assert.deepEqual(await checkAuthorizeRequest(params({client_id:'https://evil.example/c.json'}),clientFetch()),{ok:false,redirect:null,error:'invalid_client'});
});
test('authorize: PKCE S256 only, one scope, our resource; errors go back with state and iss',async()=>{
  for(const [over,error] of [[{code_challenge_method:'plain'},'invalid_request'],[{code_challenge:''},'invalid_request'],[{code_challenge:'short'},'invalid_request'],
    [{response_type:'token'},'unsupported_response_type'],[{scope:'meals:read_add meals:write'},'invalid_scope'],[{resource:'https://evil.example/mcp'},'invalid_target']]){
    const check=await checkAuthorizeRequest(params(over),clientFetch());
    assert.equal(check.ok,false);assert.equal(check.error,error);
    const back=new URL(check.redirect);
    assert.equal(back.origin+back.pathname,REDIRECT);assert.equal(back.searchParams.get('error'),error);
    assert.equal(back.searchParams.get('state'),'opaque-state');assert.equal(back.searchParams.get('iss'),metadata.OAUTH_ISSUER);
  }
  const noMethod=new URLSearchParams(params());noMethod.delete('code_challenge_method');
  assert.equal((await checkAuthorizeRequest(noMethod,clientFetch())).error,'invalid_request');
});
test('authorization responses always carry iss (RFC 9207)',()=>{
  const url=new URL(authorizationRedirect(REDIRECT,{code:'c',state:null}));
  assert.equal(url.searchParams.get('iss'),metadata.OAUTH_ISSUER);assert.equal(url.searchParams.has('state'),false);
});

function fakeDb(answer={data:'token-id',error:null}){const calls=[];return{calls,rpc:async(name,args)=>{calls.push({name,args});return typeof answer==='function'?answer(name,args):answer;}};}
const form=over=>new URLSearchParams({grant_type:'authorization_code',client_id:CLIENT,code:'mfa_code_'+'c'.repeat(32),code_verifier:verifier,redirect_uri:REDIRECT,...over});
test('token: the code exchange sends only hashes and S256(verifier)',async()=>{
  const db=fakeDb(),result=await exchangeToken(form(),db);
  assert.equal(result.status,200);assert.equal(result.body.token_type,'Bearer');assert.equal(result.body.scope,'meals:read_add');assert.equal(result.body.expires_in,3600);
  assert.match(result.body.access_token,/^mfa_oauth_[A-Za-z0-9]{32}$/);assert.match(result.body.refresh_token,/^mfa_refresh_[A-Za-z0-9]{32}$/);
  const [{name,args}]=db.calls;assert.equal(name,'oauth_exchange_code');
  assert.equal(args.p_challenge,s256(verifier));assert.equal(args.p_challenge,challenge);
  assert.equal(args.p_access_hash,tokens.hashToken(result.body.access_token));assert.equal(args.p_refresh_hash,tokens.hashToken(result.body.refresh_token));
  assert.equal(args.p_resource,metadata.MCP_RESOURCE);
  assert.equal(JSON.stringify(args).includes(result.body.access_token),false);assert.equal(JSON.stringify(args).includes('c'.repeat(32)),false,'no plain code');
});
test('token: a missing or malformed verifier never reaches the database',async()=>{
  for(const code_verifier of ['','short','x'.repeat(129),'bad verifier with spaces and more than forty three characters']){
    const db=fakeDb(),result=await exchangeToken(form({code_verifier}),db);
    assert.deepEqual(result,{status:400,body:{error:'invalid_request'}});assert.equal(db.calls.length,0);
  }
});
test('token: a refused code, a wrong grant, a foreign resource or no client are refused',async()=>{
  assert.deepEqual(await exchangeToken(form(),fakeDb({data:null,error:null})),{status:400,body:{error:'invalid_grant'}});
  assert.deepEqual(await exchangeToken(form({grant_type:'password'}),fakeDb()),{status:400,body:{error:'unsupported_grant_type'}});
  assert.deepEqual(await exchangeToken(form({resource:'https://evil.example/mcp'}),fakeDb()),{status:400,body:{error:'invalid_target'}});
  const noClient=form();noClient.delete('client_id');assert.equal((await exchangeToken(noClient,fakeDb())).body.error,'invalid_client');
  assert.deepEqual(await exchangeToken(form(),fakeDb({error:{code:'XX000'}})),{status:503,body:{error:'temporarily_unavailable'}});
});
test('token: refresh rotates both tokens by hash',async()=>{
  const db=fakeDb(),old='mfa_refresh_'+'r'.repeat(32),result=await exchangeToken(new URLSearchParams({grant_type:'refresh_token',client_id:CLIENT,refresh_token:old}),db);
  assert.equal(result.status,200);assert.notEqual(result.body.refresh_token,old);
  const [{name,args}]=db.calls;assert.equal(name,'oauth_rotate_refresh');assert.equal(args.p_refresh_hash,tokens.hashToken(old));assert.equal(args.p_new_refresh_hash,tokens.hashToken(result.body.refresh_token));
  assert.deepEqual(await exchangeToken(new URLSearchParams({grant_type:'refresh_token',client_id:CLIENT,refresh_token:old}),fakeDb({data:null,error:null})),{status:400,body:{error:'invalid_grant'}});
});
test('revoke: hashes the token and answers 200 whether or not it existed (RFC 7009)',async()=>{
  const db=fakeDb(),token='mfa_oauth_'+'a'.repeat(32);
  assert.deepEqual(await revokeOAuthToken(new URLSearchParams({token,client_id:CLIENT}),db),{status:200,body:{}});
  assert.deepEqual(db.calls,[{name:'oauth_revoke',args:{p_hash:tokens.hashToken(token),p_client_id:CLIENT}}]);
});

test('scope: an OAuth connection may list, read and log, never correct',()=>{
  const identity={userId:'u',tokenId:'t',mode:'read_add'};
  assert.deepEqual(['list_meals','get_meal','log_meal','correct_meal'].map(name=>toolAllowed(identity,name)),[true,true,true,false]);
  assert.deepEqual(['list_meals','get_meal','log_meal','correct_meal'].map(name=>toolAllowed({...identity,mode:'read_only'},name)),[true,true,false,false]);
  assert.doesNotThrow(()=>tokens.requireAgentAdd(identity));
  assert.throws(()=>tokens.requireAgentWrite(identity),e=>e.status===403);
});
test('an OAuth token is refused (403) on every route but /mcp',async()=>{
  const request=new Request('http://local/api/agent/meals',{headers:{Authorization:'Bearer mfa_oauth_'+'A'.repeat(32)}});
  await assert.rejects(tokens.authenticateBearer(request,1,{from:()=>assert.fail('looked up')}),e=>e.status===403);
  await assert.rejects(tokens.authenticateAddressKey('mfa_oauth_'+'A'.repeat(32),1,{from:()=>assert.fail('looked up')}),e=>e.status===401);
  await assert.rejects(tokens.authenticateLinkKey('mfa_oauth_'+'A'.repeat(32),1,{from:()=>assert.fail('looked up')}),e=>e.status===401);
});
test('an OAuth token row must be an oauth read_add row; a key row cannot pose as one',async()=>{
  const token='mfa_oauth_'+'B'.repeat(32),request=new Request('http://local/mcp',{headers:{Authorization:'Bearer '+token}});
  const store=row=>({from:()=>({select(){return this},eq(){return this},maybeSingle:async()=>({data:row,error:null})}),rpc:async()=>({data:true,error:null})});
  const future=new Date(Date.now()+3600e3).toISOString();
  assert.deepEqual(await tokens.authenticateMcpBearer(request,1,store({id:'t',user_id:'u',revoked_at:null,mode:'read_add',access_kind:'oauth',expires_at:future})),{userId:'u',tokenId:'t',mode:'read_add'});
  await assert.rejects(tokens.authenticateMcpBearer(request,1,store({id:'t',user_id:'u',revoked_at:null,mode:'read_write',access_kind:'token',expires_at:null})),e=>e.status===401||e.status===503);
  await assert.rejects(tokens.authenticateMcpBearer(request,1,store({id:'t',user_id:'u',revoked_at:null,mode:'read_add',access_kind:'oauth',expires_at:new Date(Date.now()-1000).toISOString()})),e=>e.status===401);
  const key=new Request('http://local/mcp',{headers:{Authorization:'Bearer mfa_live_'+'B'.repeat(32)}});
  await assert.rejects(tokens.authenticateMcpBearer(key,1,store({id:'t',user_id:'u',revoked_at:null,mode:'read_add',access_kind:'oauth',expires_at:future})),e=>e.status===401);
});

test('the waiting request is a short, HttpOnly, Secure cookie scoped to /oauth and is read back whole',async()=>{
  const {pendingCookie,readPending,clearedPendingCookie,PENDING_COOKIE}=await import('../src/lib/oauth/pending.ts');
  const query=params().toString(),cookie=pendingCookie(query);
  for(const flag of ['Path=/oauth','Max-Age=600','HttpOnly','Secure','SameSite=Lax'])assert.ok(cookie.includes(flag),flag);
  assert.equal(readPending(`other=1; ${cookie.split(';')[0]}; x=2`).toString(),query);
  assert.equal(readPending('other=1'),null);assert.equal(readPending(`${PENDING_COOKIE}=${'a'.repeat(5000)}`),null);
  assert.match(clearedPendingCookie(),/Max-Age=0/);
});
test('the decision re-checks the session, the guest rule and the request before any code is issued',async()=>{
  const {readFileSync}=await import('node:fs');
  const action=readFileSync(new URL('../src/app/(auth)/oauth/approve/actions.ts',import.meta.url),'utf8');
  assert.match(action,/^'use server';/,'a server action: Next refuses cross-origin posts');
  const order=['if(!user||user.is_anonymous!==false)','checkAuthorizeRequest(','approveAuthorization('].map(text=>action.indexOf(text));
  assert.ok(order.every(at=>at>0),'all checks present');assert.deepEqual([...order].sort((a,b)=>a-b),order,'checks run before the code is issued');
});
test('a refused authorize request clears any older waiting request',async()=>{
  const {readFileSync}=await import('node:fs');
  const route=readFileSync(new URL('../src/app/oauth/authorize/route.ts',import.meta.url),'utf8');
  assert.match(route,/if\(!check\.ok\)return refuse\(/);assert.match(route,/const refuse=.*clearedPendingCookie\(\)/);
});

test('every /oauth page refuses to be framed (reviewer C1, RFC 9700 4.16)',async()=>{
  const {readFileSync}=await import('node:fs');
  const config=readFileSync(new URL('../next.config.ts',import.meta.url),'utf8');
  assert.match(config,/source: '\/oauth\/:path\*', headers: \[\{key: 'Content-Security-Policy', value: "frame-ancestors 'none'"\}, \{key: 'X-Frame-Options', value: 'DENY'\}\]/);
});

test('the approval form and results render the drawn words in EN and JA',async()=>{
  const React=(await import('react')).default,{renderToStaticMarkup}=await import('react-dom/server');
  const {ApproveForm}=await import('../src/app/(auth)/oauth/approve/ApproveForm.tsx');
  const {OAuthResult}=await import('../src/app/(auth)/oauth/approve/OAuthResult.tsx');
  const {readFileSync}=await import('node:fs');
  for(const locale of ['en','ja']){
    const m=JSON.parse(readFileSync(new URL(`../messages/${locale}.json`,import.meta.url),'utf8'));
    const words={approve:m.oauth.approve,cancel:m.agents.cancel,failed:m.oauth.failed,approvedTitle:m.oauth.approvedTitle,revokeUnderAgents:m.oauth.revokeUnderAgents,returnTo:m.oauth.returnTo,
      cancelledTitle:m.oauth.cancelledTitle,cancelledBody:m.oauth.cancelledBody,backTo:m.oauth.backTo,invalidTitle:m.oauth.invalidTitle,invalidBody:m.oauth.invalidBody};
    const html=renderToStaticMarkup(React.createElement(ApproveForm,{words},React.createElement('p',null,m.agents.canRead)));
    assert.match(html,new RegExp(`<button[^>]*value="approve" name="decision">${m.oauth.approve}<`));
    assert.match(html,new RegExp(`<button[^>]*value="deny" name="decision">${m.agents.cancel}<`));
    assert.ok(html.includes(m.agents.canRead));
    const done=renderToStaticMarkup(React.createElement(OAuthResult,{mark:'✓',title:m.oauth.approvedTitle,body:m.oauth.revokeUnderAgents,href:'https://chatgpt.com/cb?code=x',link:m.oauth.returnTo}));
    assert.ok(done.includes('href="https://chatgpt.com/cb?code=x"'));assert.ok(done.includes(m.oauth.revokeUnderAgents));
  }
  for(const key of Object.keys(JSON.parse(readFileSync(new URL('../messages/en.json',import.meta.url),'utf8')).oauth))
    assert.ok(JSON.parse(readFileSync(new URL('../messages/ja.json',import.meta.url),'utf8')).oauth[key],'ja '+key);
});
