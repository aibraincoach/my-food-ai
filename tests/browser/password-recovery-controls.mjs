// Local controls for tests/browser/password-recovery-flow.mjs: makes accounts, reads the local inbox, ages a recovery session,
// and counts password changes. Works only against a disposable stack started with MFA_STACK_CONFIRM=1.
import http from 'node:http';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {createServerClient} from '@supabase/ssr';
import {createClient} from '@supabase/supabase-js';

const {MFA_TEST_DISPOSABLE, NEXT_PUBLIC_SUPABASE_URL: gateway, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: key, SUPABASE_SECRET_KEY: secret, TEST_SQL_DATABASE_URL: db, TEST_MAILPIT_URL: mail} = process.env;
assert.equal(MFA_TEST_DISPOSABLE, '1', 'Disposable stack required');
assert.ok(mail, 'Start the stack with MFA_STACK_CONFIRM=1: the reset link comes from its local inbox');
for (const url of [gateway, db, mail]) assert.equal(new URL(url).hostname, '127.0.0.1');
const sql = text => { const r = spawnSync('psql', ['-XqAt', '-v', 'ON_ERROR_STOP=1', '--dbname', db], {input: text, encoding: 'utf8'}); assert.equal(r.status, 0, r.stderr); return r.stdout.trim(); };
const admin = createClient(gateway, secret, {auth: {persistSession: false}}), created = new Set();
sql(`create table if not exists public.password_changes_1270(at timestamptz default now());
create or replace function public.note_password_change_1270() returns trigger language plpgsql security definer set search_path=public as $$begin insert into password_changes_1270 default values;return new;end$$;
drop trigger if exists note_password_change_1270 on auth.users;
create trigger note_password_change_1270 after update of encrypted_password on auth.users for each row when (old.encrypted_password is distinct from new.encrypted_password) execute function public.note_password_change_1270();`);
const client = jar => createServerClient(gateway, key, {cookies: {getAll: () => [...jar.values()], setAll: rows => { for (const c of rows) if (c.options?.maxAge === 0) jar.delete(c.name); else jar.set(c.name, c); }}});
const answer = (jar, {data, error}) => ({status: error ? 400 : 200, cookies: [...jar.values()], claims: data.session ? JSON.parse(Buffer.from(data.session.access_token.split('.')[1], 'base64url')).amr : []});
const routes = {
  async new() {
    const email = `app1270-${randomUUID()}@example.com`, password = 'Initial1270-Password!';
    const {data, error} = await admin.auth.admin.createUser({email, password, email_confirm: true}); assert.ifError(error); created.add(data.user.id);
    sql(`insert into public.profiles(id,handle) values('${data.user.id}','app1270_${data.user.id.slice(0, 8)}') on conflict do nothing;`);
    return {id: data.user.id, email, password};
  },
  async message({email}) {
    const {messages = []} = await (await fetch(`${mail}/api/v1/messages`)).json(), found = messages.find(m => m.To.some(to => to.Address === email));
    if (!found) return {ready: false};
    const body = await (await fetch(`${mail}/api/v1/message/${found.ID}`)).json();
    const links = [...(body.HTML || body.Text).matchAll(/href=["']([^"']+)["']/gi)].map(m => m[1].replaceAll('&amp;', '&'));
    return {ready: true, link: links.find(link => /\/verify\?|token_hash=/.test(link))};
  },
  async session({email, password}) { const jar = new Map(); return answer(jar, await client(jar).auth.signInWithPassword({email, password})); },
  async age({id, cookies}) {
    assert.ok(created.has(id)); const jar = new Map(cookies.map(({name, value}) => [name, {name, value}])), user = client(jar);
    assert.equal((await user.auth.getUser()).data.user?.id, id);
    sql(`update auth.mfa_amr_claims set updated_at=now()-interval '16 minutes' where session_id in(select id from auth.sessions where user_id='${id}') and authentication_method='recovery';`);
    return answer(jar, await user.auth.refreshSession());
  },
  async writes() { return {writes: Number(sql('select count(*) from public.password_changes_1270'))}; },
};
http.createServer(async (request, response) => {
  try {
    const chunks = []; for await (const chunk of request) chunks.push(chunk);
    const route = routes[new URL(request.url, gateway).pathname.replace('/__fixture/', '')]; assert.ok(route, 'Unknown control');
    const data = await route(chunks.length ? JSON.parse(Buffer.concat(chunks)) : {});
    response.writeHead(200, {'content-type': 'application/json'}).end(JSON.stringify(data));
  } catch (error) { response.writeHead(500).end(JSON.stringify({error: error.message})); }
}).listen(Number(process.argv[2]), '127.0.0.1', () => console.log('ready'));
