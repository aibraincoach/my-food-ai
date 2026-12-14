// Round 51 (#1450): the OAuth rules that live in SQL, against the disposable stack.
import test from 'node:test';import assert from 'node:assert/strict';import {randomUUID,createHash} from 'node:crypto';import {execFileSync} from 'node:child_process';
const database=process.env.TEST_SQL_DATABASE_URL;
const local=process.env.MFA_TEST_DISPOSABLE==='1'&&database&&['127.0.0.1','localhost'].includes(new URL(database).hostname);
const h=value=>createHash('sha256').update(value).digest('hex');
test('codes are single use and short-lived, PKCE binds them, refresh rotates, revoking ends both tokens',{skip:!local},()=>{
 const person=randomUUID(),other=randomUUID(),client='https://chatgpt.com/oauth/client.json',redirect='https://chatgpt.com/connector_platform_oauth_redirect',resource='http://127.0.0.1:3000/mcp';
 const challenge='c'.repeat(43),code=h('code-'+person),late=h('late-'+person),wrong=h('wrong-'+person);
 const issue=(hash,who=person)=>`perform public.oauth_issue_code('${who}','${hash}','${client}','ChatGPT','${redirect}','${challenge}','meals:read_add','${resource}');`;
 const refused=(label,call)=>`if ${call} is not null then raise exception 'Accepted: ${label}';end if;`;
 const exchange=(hash,access,refresh,{redirect:r=redirect,challenge:c=challenge,client:k=client}={})=>`public.oauth_exchange_code('${hash}','${k}','${r}','${c}','${resource}','${h(access)}','${access.slice(-4)}','${h(refresh)}')`;
 const sql=`begin;set local statement_timeout='10s';set local lock_timeout='1s';
 insert into auth.users(id)values('${person}'),('${other}');
 do $proof$ declare token uuid;rotated uuid;begin
 ${issue(code)}${issue(late)}${issue(wrong)}
 if exists(select 1 from public.oauth_codes where code_hash in('${code}','${late}') and(user_id<>'${person}' or expires_at>now()+interval '10 minutes'))then raise exception 'Code lifetime';end if;
 -- A wrong redirect URI, PKCE challenge or client burns the code.
 ${refused('wrong redirect',exchange(wrong,'a1','r1',{redirect:'https://evil.example/cb'}))}
 ${refused('used after a failed try',exchange(wrong,'a1','r1'))}
 ${refused('wrong PKCE',exchange(late,'a2','r2',{challenge:'d'.repeat(43)}))}
 ${refused('wrong client',exchange(code,'a3','r3',{client:'https://chatgpt.com/oauth/x/client.json'}))}
 ${issue(h('fresh-'+person))}
 token:=${exchange(h('fresh-'+person),'access-1','refresh-1')};
 if not exists(select 1 from public.agent_tokens where id=token and user_id='${person}' and access_kind='oauth' and mode='read_add' and token_hash='${h('access-1')}'
  and expires_at between now()+interval '59 minutes' and now()+interval '61 minutes' and revoked_at is null)then raise exception 'Issued token row';end if;
 if exists(select 1 from public.agent_tokens where token_hash in('access-1','refresh-1'))or exists(select 1 from public.oauth_refresh where refresh_hash='refresh-1')then raise exception 'Plain secret stored';end if;
 -- Reusing a code is refused and revokes what it issued.
 ${refused('reused code',exchange(h('fresh-'+person),'access-x','refresh-x'))}
 if not exists(select 1 from public.agent_tokens where id=token and revoked_at is not null)then raise exception 'Reuse did not revoke';end if;
 -- Expired code.
 ${issue(h('old-'+person))}
 update public.oauth_codes set expires_at=now()-interval '1 second' where code_hash='${h('old-'+person)}';
 ${refused('expired code',exchange(h('old-'+person),'a4','r4'))}
 -- Refresh rotation; replaying the old refresh token revokes the connection.
 ${issue(h('second-'+person))}
 token:=${exchange(h('second-'+person),'access-2','refresh-2')};
 rotated:=public.oauth_rotate_refresh('${h('refresh-2')}','${client}',null,'${h('access-3')}','ss-3','${h('refresh-3')}',0);
 if rotated<>token or not exists(select 1 from public.agent_tokens where id=token and token_hash='${h('access-3')}' and revoked_at is null)then raise exception 'Rotation';end if;
 ${refused('foreign client refresh',`public.oauth_rotate_refresh('${h('refresh-3')}','https://chatgpt.com/oauth/x/client.json',null,'${h('access-z')}','ss-z','${h('refresh-z')}',0)`)}
 -- Two generations back still counts as a replay (reviewer N1).
 -- A spent token past its own expiry is pruned at the next rotation; a live one stays.
 insert into public.oauth_refresh_spent(refresh_hash,agent_token_id,expires_at) values('${h('long-gone')}',token,now()-interval '1 second');
 if public.oauth_rotate_refresh('${h('refresh-3')}','${client}',null,'${h('access-3b')}','ss3b','${h('refresh-3b')}',0) is null then raise exception 'Second rotation';end if;
 if exists(select 1 from public.oauth_refresh_spent where refresh_hash='${h('long-gone')}')then raise exception 'Expired spent row kept';end if;
 if not exists(select 1 from public.oauth_refresh_spent where refresh_hash='${h('refresh-2')}' and expires_at>now())
  or not exists(select 1 from public.oauth_refresh_spent where refresh_hash='${h('refresh-3')}' and expires_at>now())then raise exception 'Live spent rows not kept with their expiry';end if;
 ${refused('replayed refresh',`public.oauth_rotate_refresh('${h('refresh-2')}','${client}',null,'${h('access-4')}','ss-4','${h('refresh-4')}',0)`)}
 if not exists(select 1 from public.agent_tokens where id=token and revoked_at is not null)then raise exception 'Replay did not revoke';end if;
 ${refused('refresh after revoke',`public.oauth_rotate_refresh('${h('refresh-3')}','${client}',null,'${h('access-5')}','ss-5','${h('refresh-5')}',0)`)}
 -- RFC 7009: the refresh token revokes the connection, so the access token dies too.
 ${issue(h('third-'+person))}
 token:=${exchange(h('third-'+person),'access-6','refresh-6')};
 perform public.oauth_revoke('${h('refresh-6')}','${client}');
 if not exists(select 1 from public.agent_tokens where id=token and revoked_at is not null)then raise exception 'Revoke';end if;
 ${refused('refresh of a revoked connection',`public.oauth_rotate_refresh('${h('refresh-6')}','${client}',null,'${h('access-7')}','ss-7','${h('refresh-7')}',0)`)}
 -- An OAuth connection may log a meal (read_add) but agent_correct_meal refuses it.
 ${issue(h('fourth-'+person))}
 token:=${exchange(h('fourth-'+person),'access-8','refresh-8')};
 begin perform public.agent_correct_meal('${person}',token,gen_random_uuid(),'x');raise exception 'Correction allowed';exception when sqlstate 'PT403' then null;end;
 -- The connection is tied to its person: another person's id is refused.
 begin perform public.agent_log_meal('${other}',token,'Fixture','2000-01-01','UTC');raise exception 'Cross-person log allowed';exception when sqlstate '42501' then null;end;
 -- Revoking on the Agents page (owner sets revoked_at) also ends refresh.
 update public.agent_tokens set revoked_at=now() where id=token;
 ${refused('refresh after Agents-page revoke',`public.oauth_rotate_refresh('${h('refresh-8')}','${client}',null,'${h('access-9')}','ss-9','${h('refresh-9')}',0)`)}
 -- Approving again replaces the person's earlier connection to the same client.
 ${issue(h('fifth-'+person))}${issue(h('sixth-'+person))}
 token:=${exchange(h('fifth-'+person),'access-10','refresh-10')};
 rotated:=${exchange(h('sixth-'+person),'access-11','refresh-11')};
 if not exists(select 1 from public.agent_tokens where id=token and revoked_at is not null)or not exists(select 1 from public.agent_tokens where id=rotated and revoked_at is null)
  then raise exception 'Re-approval did not replace the old connection';end if;
 -- Clients reach none of it.
 execute 'set local role authenticated';
 begin perform public.oauth_rotate_refresh('${h('refresh-8')}','${client}',null,'x','ssss','y',0);raise exception 'Client rotated';exception when insufficient_privilege then null;end;
 begin perform 1 from public.oauth_codes;raise exception 'Client read codes';exception when insufficient_privilege then null;end;
 execute 'reset role';
 end $proof$;select 'oauth-db-pass';rollback;`;
 const output=execFileSync('psql',['-XqAt','--dbname',database,'-v','ON_ERROR_STOP=1'],{input:sql,encoding:'utf8',timeout:20000,maxBuffer:1e6});
 assert.match(output,/oauth-db-pass/);
});
// The refresh grace window (planner 01:26Z): REFRESH_GRACE_SECONDS from the
// service, both edges. A parallel retry inside it gets a fresh pair; a replay
// of the token just replaced after it revokes, as does any older token.
test('refresh grace window: a parallel retry gets a sibling pair; 29 s in is honoured, 31 s revokes',{skip:!local},async()=>{
 const {spawn}=await import('node:child_process');
 const {REFRESH_GRACE_SECONDS}=await import('../src/lib/oauth/service.ts');assert.equal(REFRESH_GRACE_SECONDS,30);
 const client='https://chatgpt.com/oauth/client.json',redirect='https://chatgpt.com/connector_platform_oauth_redirect',resource='http://127.0.0.1:3000/mcp';
 const psql=sql=>execFileSync('psql',['-XqAt','--dbname',database,'-v','ON_ERROR_STOP=1'],{input:sql,encoding:'utf8',timeout:20000});
 const later=sql=>new Promise((resolve,reject)=>{const child=spawn('psql',['-XqAt','--dbname',database,'-v','ON_ERROR_STOP=1']);let out='',err='';child.stdout.on('data',d=>out+=d);child.stderr.on('data',d=>err+=d);child.on('close',code=>code===0?resolve(out.trim()):reject(new Error(err)));child.stdin.end(sql);});
 const people=[];
 const connect=()=>{const person=randomUUID();people.push(person);return {person,token:psql(`insert into auth.users(id)values('${person}');
 select public.oauth_issue_code('${person}','${h('g-code'+person)}','${client}','ChatGPT','${redirect}','${'c'.repeat(43)}','meals:read_add','${resource}');
 select public.oauth_exchange_code('${h('g-code'+person)}','${client}','${redirect}','${'c'.repeat(43)}','${resource}','${h('g-access-1'+person)}','ss-1','${h('g-refresh-1'+person)}');`).split('\n').filter(Boolean).pop()};};
 const rotate=(person,from,to)=>`select coalesce(public.oauth_rotate_refresh('${h(from+person)}','${client}',null,'${h('a-'+to+person)}','ss-x','${h(to+person)}',${REFRESH_GRACE_SECONDS})::text,'refused');`;
 const revoked=token=>psql(`select revoked_at is not null from public.agent_tokens where id='${token}';`).trim()==='t';
 try{
  // 1. Two requests with the same token at once: the waiter gets a fresh pair.
  const a=connect();assert.match(a.token,/^[0-9a-f-]{36}$/);
  const first=later(`begin;set local statement_timeout='10s';${rotate(a.person,'g-refresh-1','g-refresh-2')}select pg_sleep(1.5);commit;`);
  await new Promise(resolve=>setTimeout(resolve,500));
  const second=later(`set statement_timeout='10s';${rotate(a.person,'g-refresh-1','g-refresh-3')}`);
  const [won,retried]=await Promise.all([first,second]);
  assert.equal(won.split('\n')[0],a.token);assert.equal(retried,a.token,'the parallel retry rotated again');
  assert.equal(revoked(a.token),false,'still connected');
  // ...and the newest refresh token is the one that works next.
  assert.equal(psql(rotate(a.person,'g-refresh-3','g-refresh-4')).trim(),a.token);
  // 2. Edges: the token just replaced, presented 29 s later, is honoured...
  const b=connect();assert.equal(psql(rotate(b.person,'g-refresh-1','g-refresh-2')).trim(),b.token);
  psql(`update public.oauth_refresh set rotated_at=now()-interval '29 seconds' where agent_token_id='${b.token}';`);
  assert.equal(psql(rotate(b.person,'g-refresh-1','g-refresh-3')).trim(),b.token,'29 s: honoured');assert.equal(revoked(b.token),false);
  // ...but once a pair is used, one replaced two rotations ago is a replay even inside the window.
  assert.equal(psql(rotate(b.person,'g-refresh-2','g-refresh-4')).trim(),b.token);
  assert.equal(psql(rotate(b.person,'g-refresh-1','g-refresh-5')).trim(),'refused');assert.equal(revoked(b.token),true,'older token: revoked');
  // 3. 31 s later the token just replaced is a replay and revokes.
  const c=connect();assert.equal(psql(rotate(c.person,'g-refresh-1','g-refresh-2')).trim(),c.token);
  psql(`update public.oauth_refresh set rotated_at=now()-interval '31 seconds' where agent_token_id='${c.token}';`);
  assert.equal(psql(rotate(c.person,'g-refresh-1','g-refresh-3')).trim(),'refused','31 s: refused');assert.equal(revoked(c.token),true,'31 s: revoked');
 }finally{if(people.length)psql(`delete from auth.users where id in(${people.map(p=>`'${p}'`).join(',')});`);}
});

// Reviewer G1 (planner 02:58Z): after a parallel retry the client keeps ONE of
// the two responses, and we can't know which. Either pair must keep working
// past the window; the other one, presented after the kept one was used, is a
// replay and revokes. The access token is the last one issued, so a client that
// kept the older pair gets 401 once and refreshes with its kept token.
test('sibling pairs: whichever pair the client kept still refreshes after the window; the other is then a replay',{skip:!local},async()=>{
 const {REFRESH_GRACE_SECONDS}=await import('../src/lib/oauth/service.ts');
 const client='https://chatgpt.com/oauth/client.json',redirect='https://chatgpt.com/connector_platform_oauth_redirect',resource='http://127.0.0.1:3000/mcp';
 const psql=sql=>execFileSync('psql',['-XqAt','--dbname',database,'-v','ON_ERROR_STOP=1'],{input:sql,encoding:'utf8',timeout:20000});
 const people=[];
 const connect=()=>{const person=randomUUID();people.push(person);return {person,token:psql(`insert into auth.users(id)values('${person}');
 select public.oauth_issue_code('${person}','${h('s-code'+person)}','${client}','ChatGPT','${redirect}','${'c'.repeat(43)}','meals:read_add','${resource}');
 select public.oauth_exchange_code('${h('s-code'+person)}','${client}','${redirect}','${'c'.repeat(43)}','${resource}','${h('s-access-1'+person)}','ss-1','${h('s-1'+person)}');`).split('\n').filter(Boolean).pop()};};
 const rotate=(person,from,to)=>psql(`select coalesce(public.oauth_rotate_refresh('${h(from+person)}','${client}',null,'${h('a-'+to+person)}','ss-x','${h(to+person)}',${REFRESH_GRACE_SECONDS})::text,'refused');`).trim();
 const revoked=token=>psql(`select revoked_at is not null from public.agent_tokens where id='${token}';`).trim()==='t';
 const pastWindow=token=>psql(`update public.oauth_refresh set rotated_at=now()-interval '31 seconds' where agent_token_id='${token}';`);
 try{
  for(const kept of ['s-2','s-3']){
   const other=kept==='s-2'?'s-3':'s-2';
   const c=connect();
   assert.equal(rotate(c.person,'s-1','s-2'),c.token);
   assert.equal(rotate(c.person,'s-1','s-3'),c.token,'the retry is honoured');
   pastWindow(c.token);
   assert.equal(rotate(c.person,kept,'s-4'),c.token,`kept ${kept}: still refreshes after the window`);assert.equal(revoked(c.token),false);
   assert.equal(rotate(c.person,'s-4','s-5'),c.token,'and the chain goes on');
   assert.equal(rotate(c.person,other,'s-6'),'refused');assert.equal(revoked(c.token),true,`the unused sibling ${other} is a replay`);
  }
  // A second retry replaces the sibling. The replaced one is refused, not a replay.
  const d=connect();
  assert.equal(rotate(d.person,'s-1','s-2'),d.token);assert.equal(rotate(d.person,'s-1','s-3'),d.token);assert.equal(rotate(d.person,'s-1','s-7'),d.token);
  assert.equal(rotate(d.person,'s-3','s-8'),'refused');assert.equal(revoked(d.token),false,'replaced sibling: refused, connection kept');
  assert.equal(rotate(d.person,'s-7','s-9'),d.token);
  // Revoking by a sibling refresh token ends the connection (RFC 7009).
  const e=connect();assert.equal(rotate(e.person,'s-1','s-2'),e.token);assert.equal(rotate(e.person,'s-1','s-3'),e.token);
  psql(`select public.oauth_revoke('${h('s-3'+e.person)}','${client}');`);assert.equal(revoked(e.token),true);
 }finally{if(people.length)psql(`delete from auth.users where id in(${people.map(p=>`'${p}'`).join(',')});`);}
});

// Perplexity 3ebe0900: two approvals for the same person and client exchanged at
// once must still leave one live connection (one waits for the other's lock).
test('two exchanges at once for one person and client leave exactly one live connection',{skip:!local},async()=>{
 const {spawn}=await import('node:child_process');
 const client='https://chatgpt.com/oauth/client.json',redirect='https://chatgpt.com/connector_platform_oauth_redirect',resource='http://127.0.0.1:3000/mcp';
 const psql=sql=>execFileSync('psql',['-XqAt','--dbname',database,'-v','ON_ERROR_STOP=1'],{input:sql,encoding:'utf8',timeout:20000});
 const later=sql=>new Promise((resolve,reject)=>{const child=spawn('psql',['-XqAt','--dbname',database,'-v','ON_ERROR_STOP=1']);let out='',err='';child.stdout.on('data',d=>out+=d);child.stderr.on('data',d=>err+=d);child.on('close',code=>code===0?resolve(out.trim()):reject(Error(err)));child.stdin.end(sql);});
 const person=randomUUID();
 const issue=name=>`select public.oauth_issue_code('${person}','${h(name+person)}','${client}','ChatGPT','${redirect}','${'c'.repeat(43)}','meals:read_add','${resource}');`;
 const exchange=name=>`select public.oauth_exchange_code('${h(name+person)}','${client}','${redirect}','${'c'.repeat(43)}','${resource}','${h('acc-'+name+person)}','ss-1','${h('ref-'+name+person)}');`;
 try{
  psql(`insert into auth.users(id)values('${person}');${issue('x-code-a')}${issue('x-code-b')}`);
  const first=later(`begin;set local statement_timeout='10s';${exchange('x-code-a')}select pg_sleep(1.5);commit;`);
  await new Promise(resolve=>setTimeout(resolve,500));
  const second=later(`set statement_timeout='10s';${exchange('x-code-b')}`);
  const [a,b]=await Promise.all([first,second]);
  assert.match(a.split('\n')[0],/^[0-9a-f-]{36}$/);assert.match(b,/^[0-9a-f-]{36}$/);
  const live=psql(`select t.id from public.agent_tokens t join public.oauth_refresh r on r.agent_token_id=t.id where t.user_id='${person}' and r.client_id='${client}' and t.revoked_at is null;`).trim().split('\n').filter(Boolean);
  assert.deepEqual(live,[b],'only the later exchange is live');
 }finally{psql(`delete from auth.users where id='${person}';`);}
});
