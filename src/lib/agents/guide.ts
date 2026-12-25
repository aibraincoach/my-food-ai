import {APP_NAME,SITE_URL} from '@/lib/brand';
import type {SupabaseClient} from '@supabase/supabase-js';

const escape=(value:string)=>value.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
const OWNER_WARNING="This connection reads every account's data: all people, meals, photos, reports, errors and the audit log. Make one only for an agent you run and trust.";

/** Whether this signed-in account may see the owner-only guide section. */
export async function canSeeOwnerGuide(db: Pick<SupabaseClient,'from'>, userId: string): Promise<{ok:true; role:'owner'}|{ok:false; reason:'not_owner'|'unavailable'}> {
 const {data, error} = await db.from('profiles').select('role').eq('id', userId).maybeSingle();
 if (error) return {ok:false, reason:'unavailable'};
 if (!data || (data as {role?:unknown}).role !== 'owner') return {ok:false, reason:'not_owner'};
 return {ok:true, role:'owner'};
}

/** The agent guide page: the public reference plus the owner-only section. */
export function ownerGuideHtml(origin:string=SITE_URL):string {
 const address=escape(origin+'/mcp/owner');
 return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escape(APP_NAME)} agent guide</title><style>body{margin:0;background:#EFEDE8;color:#1A1917;font:15px/1.6 system-ui,sans-serif}main{max-width:760px;margin:auto;padding:32px 20px}h1{font-size:26px}h2{font-size:20px;margin-top:32px}code{font-family:monospace;overflow-wrap:anywhere}a{color:inherit;display:inline-block;min-height:44px;line-height:44px}section{margin-top:24px;padding-top:16px;border-top:1px solid #d9d5cc}li{margin:6px 0}</style></head><body><main><h1>${escape(APP_NAME)} agent guide</h1><p>This is the public agent reference for a person's own meals. <a href="/api">Open the full reference</a>. <a href="/how-it-works">How it works</a>.</p><section id="owner-agent-connection"><h2>Owner agent connection</h2><p>Only the site owner sees this section. A connection made here reads the whole app, read-only, and every call is recorded in the audit log.</p><p><strong>Address:</strong> <code>${address}</code></p><p><strong>Key:</strong> send it with every request in the header <code>Authorization: Bearer &lt;key&gt;</code>. Never put the key in an address. It is shown only once, when you create the connection.</p><ol><li>Open <a href="/admin/access">Admin → Admin access → Agent connections</a>.</li><li>Press Connect an agent, enter a name, and press Create connection.</li><li>In your agent, paste the address as the server address and the key as the bearer token. They are two separate fields.</li></ol><p>The key stops working 30 days after you create it. To carry on, make a new connection and give your agent the new key.</p><p>${escape(OWNER_WARNING)}</p><p>It can read: every account's people, meals, photos, reports, errors and the audit log. It cannot change anything. The limit is 60 calls a minute per connection.</p></section></main></body></html>`;
}
