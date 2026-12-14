import {readFileSync} from 'node:fs';
// Round 51 (#1450): our own OAuth 2.1 layer for ChatGPT over agent tokens.
// Database rules (single use, expiry, rotation, revocation) are proven in
// tests/oauth-round51-db.test.mjs; this file covers the HTTP-free logic.
import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import * as metadata from '../src/lib/oauth/metadata.ts';
import {fetchOAuthClient,createClientCache} from '../src/lib/oauth/client.ts';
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
test('a 401 on /mcp points to the resource metadata; a 403 carries no scope challenge',()=>{
  assert.equal(metadata.mcpChallenge(),`Bearer resource_metadata="${metadata.PROTECTED_RESOURCE_METADATA_URL}", scope="meals:read_add"`);
  assert.equal(metadata.mcpChallenge(true),`Bearer error="invalid_token", resource_metadata="${metadata.PROTECTED_RESOURCE_METADATA_URL}", scope="meals:read_add"`);
  const ask=(status,auth)=>metadata.withMcpChallenge(new Request('https://x/mcp',{method:'POST',headers:auth?{authorization:'Bearer t'}:{}}),new Response(null,{status})).headers.get('WWW-Authenticate');
  assert.equal(ask(401,false),metadata.mcpChallenge());assert.equal(ask(401,true),metadata.mcpChallenge(true));
  // meals:read_add is the only scope a grant can carry, so a 403 (an OAuth token
  // calling correct_meal, or a read-only key) has nothing to step up to: an
  // insufficient_scope challenge would send a client round the consent loop.
  assert.equal(ask(403,true),null);assert.equal(ask(200,true),null);
  assert.equal('mcpScopeChallenge' in metadata,false);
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

// What the page and the decision actually read: Next's own cookie parser, which URI-decodes.
const nextCookie=async(setCookie,name)=>{const {RequestCookies}=await import('next/dist/compiled/@edge-runtime/cookies/index.js');return new RequestCookies(new Headers({cookie:'other=1; '+setCookie.split(';')[0]+'; x=2'})).get(name)?.value;};
test('the waiting request is a short, HttpOnly, Secure cookie scoped to /oauth and Next reads it back whole',async()=>{
  const {pendingCookie,readPendingQuery,clearedPendingCookie,PENDING_COOKIE}=await import('../src/lib/oauth/pending.ts');
  const query=params().toString()+'&extra='+encodeURIComponent('a&b=c:d%e'),cookie=pendingCookie(query);
  for(const flag of ['Path=/oauth','Max-Age=1800','HttpOnly','Secure','SameSite=Lax'])assert.ok(cookie.includes(flag),flag);
  const read=readPendingQuery(await nextCookie(cookie,PENDING_COOKIE));
  assert.equal(read.toString(),query);assert.equal(read.get('extra'),'a&b=c:d%e','an encoded & or = inside a value survives');
  assert.equal(readPendingQuery(undefined),null);assert.equal(readPendingQuery('a'.repeat(5000)),null);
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
  assert.match(route,/if\(!check\.ok&&check\.error!=='temporarily_unavailable'\)return refuse\(/);assert.match(route,/const refuse=.*clearedPendingCookie\(\)/);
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
test('a connection whose refresh token has expired is not "already connected"',async()=>{
  const {hasLiveConnection}=await import('../src/lib/oauth/connection.ts');
  const filters=[];const before=Date.now();
  const chain={select(cols){filters.push(['select',cols]);return chain;},eq(k,v){filters.push(['eq',k,v]);return chain;},is(k,v){filters.push(['is',k,v]);return chain;},
    gt(k,v){filters.push(['gt',k,v]);return chain;},limit(){return Promise.resolve({data:[],error:null});}};
  assert.equal(await hasLiveConnection('user','client',{from(table){assert.equal(table,'oauth_refresh');return chain;}}),false);
  const expiry=filters.find(f=>f[0]==='gt'&&f[1]==='expires_at');
  assert.ok(expiry,'filters on refresh expiry: '+JSON.stringify(filters));
  assert.ok(Date.parse(expiry[2])>=before-1000&&Date.parse(expiry[2])<=Date.now()+1000,'compared with now');
  assert.deepEqual(filters.filter(f=>f[0]==='is'),[['is','agent_tokens.revoked_at',null]]);
});
test('client metadata: a failure is cached briefly, the cache is bounded, and a chunked body is capped while read',async()=>{
  const CLIENT='https://chatgpt.com/oauth/client.json',REDIRECT='https://chatgpt.com/connector/oauth/cb';
  let fetches=0;const good=async()=>{fetches++;return new Response(JSON.stringify({client_id:CLIENT,redirect_uris:[REDIRECT]}));};
  const missing=async()=>{fetches++;return new Response('nope',{status:404});};
  const cache=createClientCache({max:2});
  await assert.rejects(fetchOAuthClient(CLIENT,missing,1_000,cache));
  await assert.rejects(fetchOAuthClient(CLIENT,missing,30_000,cache),/unavailable/);
  assert.equal(fetches,1,'a failed lookup is not repeated within a minute');
  await fetchOAuthClient(CLIENT,good,62_000,cache);assert.equal(fetches,2,'and is retried after it');
  await fetchOAuthClient(CLIENT,good,63_000,cache);assert.equal(fetches,2,'a success is cached');
  for(const id of ['a','b','c'])await assert.rejects(fetchOAuthClient(`https://chatgpt.com/oauth/${id}/client.json`,missing,64_000,cache));
  assert.ok(cache.size()<=3,'bounded: 2 failures + 1 good, was '+cache.size());
  await fetchOAuthClient(CLIENT,good,65_000,cache);assert.equal(fetches,5,'failures never push the good document out');
  // No content-length, a stream past the cap: refused without reading it all.
  let pulled=0;const body=new ReadableStream({pull(controller){pulled++;controller.enqueue(new TextEncoder().encode('x'.repeat(16_384)));if(pulled>100)controller.close();}});
  await assert.rejects(fetchOAuthClient(CLIENT,async()=>new Response(body),0,createClientCache()),/too large/);
  assert.ok(pulled<10,'stopped reading at the cap: '+pulled);
});
test('client metadata: a transient failure is cached for seconds, a definitive one for a minute (reviewer CR-N1)',async()=>{
  const CLIENT='https://chatgpt.com/oauth/client.json';
  for(const [label,fetcher,ms] of [
    ['network error',async()=>{throw new TypeError('fetch failed');},5_000],
    ['503',async()=>new Response('busy',{status:503}),5_000],
    ['429',async()=>new Response('slow down',{status:429}),5_000],
    ['404',async()=>new Response('nope',{status:404}),60_000],
    ['not JSON',async()=>new Response('<html>'),60_000],
  ]){
    let calls=0;const counted=async()=>{calls++;return fetcher();};const cache=createClientCache();
    await assert.rejects(fetchOAuthClient(CLIENT,counted,0,cache));
    await assert.rejects(fetchOAuthClient(CLIENT,counted,ms-1,cache));
    assert.equal(calls,1,label+': cached until '+ms+' ms');
    await assert.rejects(fetchOAuthClient(CLIENT,counted,ms,cache));
    assert.equal(calls,2,label+': retried at '+ms+' ms');
  }
});
test('the waiting request fits one browser cookie, or is refused (Perplexity dce084f0)',async()=>{
  const {pendingCookie,readPendingQuery,PENDING_MAX,PENDING_COOKIE}=await import('../src/lib/oauth/pending.ts');
  // The stored form is encoded once more, so '%' costs 3 bytes: a 4096-character
  // search used to become a cookie the browser drops.
  const grown=params().toString()+'&state='+'%3A'.repeat(1000);
  assert.ok(grown.length<4096&&encodeURIComponent(grown).length>PENDING_MAX);
  assert.equal(pendingCookie(grown),null,'too long once stored: refused, never a dropped cookie');
  const base=params().toString()+'&state=';const fits=base+'s'.repeat(PENDING_MAX-encodeURIComponent(base).length);
  const cookie=pendingCookie(fits);
  assert.ok(cookie,'the longest that fits is kept');assert.equal(pendingCookie(fits+'s'),null);
  assert.ok(new TextEncoder().encode(cookie).length<=4096,'whole Set-Cookie within 4096 bytes: '+cookie.length);
  assert.equal(readPendingQuery(await nextCookie(cookie,PENDING_COOKIE)).toString(),fits);
});
test('a failed approval or connection check is logged by code only, never swallowed (Perplexity 3219727f)',async()=>{
  const {readFileSync}=await import('node:fs');
  for(const [file,line] of [['actions.ts',"console.error('OAuth approval failed:'"],['page.tsx',"console.error('OAuth connection check failed:'"]]){
    const source=readFileSync(new URL('../src/app/(auth)/oauth/approve/'+file,import.meta.url),'utf8');
    assert.ok(source.includes(line+',logCode(error)'),file);assert.doesNotMatch(source,/catch\{return|\.catch\(\(\)=>/,file+': no silent catch');
    assert.doesNotMatch(source,/console\.error\([^)]*,\s*error\s*\)/,file+': never the error object');
  }
});
test('only a short identifier code reaches the log (reviewer 396edea8)',async()=>{
  const {logCode}=await import('../src/lib/oauth/log-code.ts');
  assert.equal(logCode({code:'PGRST301'}),'PGRST301');assert.equal(logCode({code:'42501'}),'42501');
  for(const value of [null,undefined,'x',{},{code:7},{code:'has space'},{code:'user@example.com'},{code:'a'.repeat(33)}])assert.equal(logCode(value),'request_failure');
});
for(const locale of ['en','ja'])test(locale+': sign-in and sign-up share one ChatGPT heading rule (planner 01:26Z)',async()=>{
  const {readFileSync}=await import('node:fs');const ts=(await import('typescript')).default;const vm=await import('node:vm');const {createTranslator}=await import('next-intl');
  const messages=JSON.parse(readFileSync(new URL('../messages/'+locale+'.json',import.meta.url),'utf8'));
  const exports={};const pending=await import('../src/lib/oauth/pending.ts');const client=await import('../src/lib/oauth/client.ts');
  const mods={'next-intl/server':{getTranslations:async namespace=>createTranslator({locale,messages,namespace})},'@/lib/oauth/client':client,'@/lib/oauth/pending':pending};
  vm.runInNewContext(ts.transpileModule(readFileSync(new URL('../src/lib/oauth/auth-heading.ts',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports,require:n=>{assert.ok(n in mods,n);return mods[n];}});
  const fill=key=>messages.oauth[key].replace('{client}',client.CHATGPT_NAME);
  assert.deepEqual(JSON.parse(JSON.stringify(await exports.oauthAuthHeading('/oauth/approve','signIn'))),{title:fill('signInTitle'),description:messages.oauth.signInBack});
  assert.deepEqual(JSON.parse(JSON.stringify(await exports.oauthAuthHeading('/oauth/approve','join'))),{title:fill('guestTitle'),description:messages.oauth.joinBack});
  for(const other of [null,'/first-meal','/oauth/approve/x'])assert.equal(await exports.oauthAuthHeading(other,'join'),null);
  for(const page of ['sign-in','sign-up']){const source=readFileSync(new URL('../src/app/(auth)/'+page+'/page.tsx',import.meta.url),'utf8');assert.ok(source.includes('oauthAuthHeading('),page);assert.ok(!source.includes('APPROVE_PATH'),page+': no own copy of the rule');}
});
test('outbound client fetches are capped per minute: 30 go out, the 31st does not, and the minute after allows again (planner 01:26Z)',async()=>{
  const {fetchOAuthClient,createClientCache,MAX_CLIENT_FETCHES_PER_MINUTE}=await import('../src/lib/oauth/client.ts');
  assert.equal(MAX_CLIENT_FETCHES_PER_MINUTE,30);
  const cache=createClientCache();let fetched=0;
  const fetcher=async()=>{fetched++;return new Response('nope',{status:404});};
  const id=i=>'https://chatgpt.com/oauth/flood'+i+'/client.json';
  for(let i=0;i<30;i++)await assert.rejects(fetchOAuthClient(id(i),fetcher,1_000,cache),e=>!e.transient);
  assert.equal(fetched,30,'30 distinct ids: 30 fetches');
  await assert.rejects(fetchOAuthClient(id(30),fetcher,1_500,cache),e=>e.transient);
  assert.equal(fetched,30,'the 31st in the same minute is refused without a fetch');
  await assert.rejects(fetchOAuthClient(id(30),fetcher,2_000,cache),e=>e.transient);
  assert.equal(fetched,30,'and the refusal is not cached as definitive');
  await assert.rejects(fetchOAuthClient(id(31),fetcher,61_001,cache),e=>!e.transient);
  assert.equal(fetched,31,'a minute later the budget is back');
  // Cache hits never spend the budget.
  const good=createClientCache({fetchesPerMinute:1});let goodFetches=0;
  const ok=async()=>{goodFetches++;return Response.json({client_id:id(99),client_name:'ChatGPT',redirect_uris:['https://chatgpt.com/cb']});};
  for(let i=0;i<5;i++)await fetchOAuthClient(id(99),ok,1_000+i,good);
  assert.equal(goodFetches,1);
});
test('a flood of made-up ids can neither evict nor starve the real client: over the cap its last good document is served (reviewer F1, Perplexity 3ebe0900)',async()=>{
  const {fetchOAuthClient,createClientCache}=await import('../src/lib/oauth/client.ts');
  const real='https://chatgpt.com/oauth/real/client.json',fake=i=>'https://chatgpt.com/oauth/fake'+i+'/client.json';
  const cache=createClientCache({max:4,fetchesPerMinute:3});let realFetches=0;
  const ok=async()=>{realFetches++;return Response.json({client_id:real,client_name:'ChatGPT',redirect_uris:['https://chatgpt.com/cb']});};
  const missing=async()=>new Response('nope',{status:404});
  assert.equal((await fetchOAuthClient(real,ok,0,cache)).clientName,'ChatGPT');
  // Six minutes later the document is stale and a flood has spent the budget.
  for(let i=0;i<3;i++)await assert.rejects(fetchOAuthClient(fake(i),missing,360_000,cache),e=>!e.transient);
  await assert.rejects(fetchOAuthClient(fake(3),missing,360_001,cache),e=>e.transient);
  // The real client is still served, from its last good document, with no fetch.
  assert.equal((await fetchOAuthClient(real,ok,360_002,cache)).clientName,'ChatGPT');assert.equal(realFetches,1);
  // A client never seen before gets the transient refusal.
  await assert.rejects(fetchOAuthClient(fake(10),missing,360_004,cache),e=>e.transient);
  // A minute on, the budget is back and the real document is refreshed.
  await fetchOAuthClient(real,ok,420_001,cache);assert.equal(realFetches,2);
});
test('the join page says "after joining" in Japanese; sign-in keeps "after signing in" (reviewer J1)',async()=>{
  const ja=JSON.parse(readFileSync('messages/ja.json','utf8')).oauth,en=JSON.parse(readFileSync('messages/en.json','utf8')).oauth;
  assert.match(ja.joinBack,/^登録したあと/);assert.match(ja.signInBack,/^サインインしたあと/);assert.ok(en.joinBack);
  assert.match(readFileSync('src/lib/oauth/auth-heading.ts','utf8'),/page==='signIn'\?'signInBack':'joinBack'/);
});
test('chatgpt.com unreachable is "try again", not "invalid": the request is kept (Perplexity 12272917)',async()=>{
  const {checkAuthorizeRequest}=await import('../src/lib/oauth/service.ts');
  const params=new URLSearchParams({client_id:'https://chatgpt.com/oauth/client.json',redirect_uri:'https://chatgpt.com/cb'});
  for(const status of [500,503,429]){
    const check=await checkAuthorizeRequest(params,async()=>new Response('busy',{status}));
    assert.deepEqual(check,{ok:false,redirect:null,error:'temporarily_unavailable'},String(status));
  }
  assert.equal((await checkAuthorizeRequest(params,async()=>new Response('nope',{status:404}))).error,'invalid_client','a missing document is still invalid');
  const page=readFileSync('src/app/(auth)/oauth/approve/page.tsx','utf8'),action=readFileSync('src/app/(auth)/oauth/approve/actions.ts','utf8');
  assert.match(page,/check\.error==='temporarily_unavailable'\)return shell\(<OAuthResult mark=\{OAUTH_MARKS\.pending\} title=\{t\('unavailableTitle',\{client\}\)\} body=\{t\('unavailableBody'\)\} href=\{APPROVE\} link=\{t\('tryAgain'\)\}\/>\);/);
  // The decision keeps the pending cookie on a transient failure (the delete comes after).
  assert.ok(action.indexOf("check.error==='temporarily_unavailable')return {state:'failed'}")>0&&action.indexOf("check.error==='temporarily_unavailable')return {state:'failed'}")<action.indexOf("if(!check.ok){store.delete("));
  for(const locale of ['en','ja']){const o=JSON.parse(readFileSync('messages/'+locale+'.json','utf8')).oauth;assert.ok(o.unavailableTitle.includes('{client}')&&o.unavailableBody&&o.tryAgain,locale);}
});
test('over the cap, the last good document is served for up to a day, not longer (reviewer 12272917)',async()=>{
  const {fetchOAuthClient,createClientCache}=await import('../src/lib/oauth/client.ts');
  const real='https://chatgpt.com/oauth/real/client.json',fake=i=>'https://chatgpt.com/oauth/day'+i+'/client.json',DAY=24*60*60_000;
  const ok=async()=>Response.json({client_id:real,client_name:'ChatGPT',redirect_uris:['https://chatgpt.com/cb']});
  const missing=async()=>new Response('nope',{status:404});
  for(const [age,served] of [[DAY-1,true],[DAY,false]]){
    const cache=createClientCache({fetchesPerMinute:1});await fetchOAuthClient(real,ok,0,cache);
    await assert.rejects(fetchOAuthClient(fake(age),missing,age,cache),e=>!e.transient);
    const result=fetchOAuthClient(real,ok,age,cache);
    if(served)assert.equal((await result).clientName,'ChatGPT');else await assert.rejects(result,e=>e.transient);
  }
});
test('authorize keeps the request when chatgpt.com is unreachable, so approve can offer Try again (reviewer cff11af0)',async()=>{
  const ts=(await import('typescript')).default,vm=await import('node:vm');
  const pending=await import('../src/lib/oauth/pending.ts');
  assert.equal(pending.PENDING_SECONDS,30*60,'30 minutes (planner 02:58Z)');
  const load=check=>{const exports={};
    vm.runInNewContext(ts.transpileModule(readFileSync('src/app/oauth/authorize/route.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,
      {exports,URL,Response,require:n=>({'@/lib/oauth/service':{checkAuthorizeRequest:async()=>check},'@/lib/oauth/pending':pending})[n]??assert.fail(n)});return exports;};
  const req=new Request('https://app.test/oauth/authorize?client_id=x&state=s');
  const busy=await load({ok:false,redirect:null,error:'temporarily_unavailable'}).GET(req);
  assert.equal(busy.status,303);assert.equal(new URL(busy.headers.get('location')).pathname,'/oauth/approve');
  assert.match(busy.headers.get('set-cookie'),new RegExp('^'+pending.PENDING_COOKIE+'=[^;]+; Path=/oauth; Max-Age=1800;'),'request kept for 30 minutes');
  const bad=await load({ok:false,redirect:null,error:'invalid_client'}).GET(req);
  assert.match(bad.headers.get('set-cookie'),/Max-Age=0/,'a definitive refusal still clears it');
});
test('already connected: the button says Reconnect ChatGPT (PM 02:59Z), and still approves',()=>{
  const page=readFileSync('src/app/(auth)/oauth/approve/page.tsx','utf8');
  assert.match(page,/approveLabel=\{already\?t\('reconnect',\{client\}\):undefined\}/);
  assert.equal(JSON.parse(readFileSync('messages/en.json','utf8')).oauth.reconnect,'Reconnect {client}');
  assert.equal(JSON.parse(readFileSync('messages/ja.json','utf8')).oauth.reconnect,'{client}に再接続');
});
