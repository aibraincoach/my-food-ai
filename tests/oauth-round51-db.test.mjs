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
 rotated:=public.oauth_rotate_refresh('${h('refresh-2')}','${client}',null,'${h('access-3')}','ss-3','${h('refresh-3')}');
 if rotated<>token or not exists(select 1 from public.agent_tokens where id=token and token_hash='${h('access-3')}' and revoked_at is null)then raise exception 'Rotation';end if;
 ${refused('foreign client refresh',`public.oauth_rotate_refresh('${h('refresh-3')}','https://chatgpt.com/oauth/x/client.json',null,'${h('access-z')}','ss-z','${h('refresh-z')}')`)}
 -- Two generations back still counts as a replay (reviewer N1).
 -- A spent token past its own expiry is pruned at the next rotation; a live one stays.
 insert into public.oauth_refresh_spent(refresh_hash,agent_token_id,expires_at) values('${h('long-gone')}',token,now()-interval '1 second');
 if public.oauth_rotate_refresh('${h('refresh-3')}','${client}',null,'${h('access-3b')}','ss3b','${h('refresh-3b')}') is null then raise exception 'Second rotation';end if;
 if exists(select 1 from public.oauth_refresh_spent where refresh_hash='${h('long-gone')}')then raise exception 'Expired spent row kept';end if;
 if not exists(select 1 from public.oauth_refresh_spent where refresh_hash='${h('refresh-2')}' and expires_at>now())
  or not exists(select 1 from public.oauth_refresh_spent where refresh_hash='${h('refresh-3')}' and expires_at>now())then raise exception 'Live spent rows not kept with their expiry';end if;
 ${refused('replayed refresh',`public.oauth_rotate_refresh('${h('refresh-2')}','${client}',null,'${h('access-4')}','ss-4','${h('refresh-4')}')`)}
 if not exists(select 1 from public.agent_tokens where id=token and revoked_at is not null)then raise exception 'Replay did not revoke';end if;
 ${refused('refresh after revoke',`public.oauth_rotate_refresh('${h('refresh-3')}','${client}',null,'${h('access-5')}','ss-5','${h('refresh-5')}')`)}
 -- RFC 7009: the refresh token revokes the connection, so the access token dies too.
 ${issue(h('third-'+person))}
 token:=${exchange(h('third-'+person),'access-6','refresh-6')};
 perform public.oauth_revoke('${h('refresh-6')}','${client}');
 if not exists(select 1 from public.agent_tokens where id=token and revoked_at is not null)then raise exception 'Revoke';end if;
 ${refused('refresh of a revoked connection',`public.oauth_rotate_refresh('${h('refresh-6')}','${client}',null,'${h('access-7')}','ss-7','${h('refresh-7')}')`)}
 -- An OAuth connection may log a meal (read_add) but agent_correct_meal refuses it.
 ${issue(h('fourth-'+person))}
 token:=${exchange(h('fourth-'+person),'access-8','refresh-8')};
 begin perform public.agent_correct_meal('${person}',token,gen_random_uuid(),'x');raise exception 'Correction allowed';exception when sqlstate 'PT403' then null;end;
 -- The connection is tied to its person: another person's id is refused.
 begin perform public.agent_log_meal('${other}',token,'Fixture','2000-01-01','UTC');raise exception 'Cross-person log allowed';exception when sqlstate '42501' then null;end;
 -- Revoking on the Agents page (owner sets revoked_at) also ends refresh.
 update public.agent_tokens set revoked_at=now() where id=token;
 ${refused('refresh after Agents-page revoke',`public.oauth_rotate_refresh('${h('refresh-8')}','${client}',null,'${h('access-9')}','ss-9','${h('refresh-9')}')`)}
 -- Approving again replaces the person's earlier connection to the same client.
 ${issue(h('fifth-'+person))}${issue(h('sixth-'+person))}
 token:=${exchange(h('fifth-'+person),'access-10','refresh-10')};
 rotated:=${exchange(h('sixth-'+person),'access-11','refresh-11')};
 if not exists(select 1 from public.agent_tokens where id=token and revoked_at is not null)or not exists(select 1 from public.agent_tokens where id=rotated and revoked_at is null)
  then raise exception 'Re-approval did not replace the old connection';end if;
 -- Clients reach none of it.
 execute 'set local role authenticated';
 begin perform public.oauth_rotate_refresh('${h('refresh-8')}','${client}',null,'x','ssss','y');raise exception 'Client rotated';exception when insufficient_privilege then null;end;
 begin perform 1 from public.oauth_codes;raise exception 'Client read codes';exception when insufficient_privilege then null;end;
 execute 'reset role';
 end $proof$;select 'oauth-db-pass';rollback;`;
 const output=execFileSync('psql',['-XqAt','--dbname',database,'-v','ON_ERROR_STOP=1'],{input:sql,encoding:'utf8',timeout:20000,maxBuffer:1e6});
 assert.match(output,/oauth-db-pass/);
});
// Two requests with the same refresh token at once (Perplexity 28c43b31): the one
// that waited on the row lock must still be seen as a replay and revoke the
// connection, not only be refused. Needs committed rows and two sessions.
test('a concurrent replay of one refresh token revokes the connection',{skip:!local},async()=>{
 const {spawn}=await import('node:child_process');
 const person=randomUUID(),client='https://chatgpt.com/oauth/client.json',redirect='https://chatgpt.com/connector_platform_oauth_redirect',resource='http://127.0.0.1:3000/mcp';
 const psql=sql=>execFileSync('psql',['-XqAt','--dbname',database,'-v','ON_ERROR_STOP=1'],{input:sql,encoding:'utf8',timeout:20000});
 const later=sql=>new Promise((resolve,reject)=>{const child=spawn('psql',['-XqAt','--dbname',database,'-v','ON_ERROR_STOP=1']);let out='',err='';child.stdout.on('data',d=>out+=d);child.stderr.on('data',d=>err+=d);child.on('close',code=>code===0?resolve(out.trim()):reject(new Error(err)));child.stdin.end(sql);});
 const rotate=(access,refresh)=>`select coalesce(public.oauth_rotate_refresh('${h('c-refresh-1'+person)}','${client}',null,'${h(access+person)}','${access.slice(-4)}','${h(refresh+person)}')::text,'refused');`;
 try{
  const token=psql(`insert into auth.users(id)values('${person}');
 select public.oauth_issue_code('${person}','${h('c-code'+person)}','${client}','ChatGPT','${redirect}','${'c'.repeat(43)}','meals:read_add','${resource}');
 select public.oauth_exchange_code('${h('c-code'+person)}','${client}','${redirect}','${'c'.repeat(43)}','${resource}','${h('c-access-1'+person)}','ss-1','${h('c-refresh-1'+person)}');`).split('\n').filter(Boolean).pop();
  assert.match(token,/^[0-9a-f-]{36}$/);
  // The first rotation holds its row lock for a moment before committing.
  const first=later(`begin;set local statement_timeout='10s';${rotate('c-access-2','c-refresh-2')}select pg_sleep(1.5);commit;`);
  await new Promise(resolve=>setTimeout(resolve,500));
  const second=later(`set statement_timeout='10s';${rotate('c-access-3','c-refresh-3')}`);
  const [won,lost]=await Promise.all([first,second]);
  assert.equal(won.split('\n')[0],token,'the first rotation wins');assert.equal(lost,'refused');
  assert.equal(psql(`select revoked_at is not null from public.agent_tokens where id='${token}';`).trim(),'t','the waiting replay revoked the connection');
 }finally{psql(`delete from auth.users where id='${person}';`);}
});
