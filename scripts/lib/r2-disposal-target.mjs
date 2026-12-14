import assert from 'node:assert/strict';
// This is the one-off #1486 production disposal, not a general project sweeper.
export const DISPOSAL_PROJECT='ukudowbsfmofisekahqb';
export const DISPOSAL_SITE='https://noexcusesfoodapp.tech';
export function disposalTarget(env){
 const database=new URL(env.SUPABASE_DB_URL),storage=new URL(env.NEXT_PUBLIC_SUPABASE_URL);
 const local=new Set(['localhost','127.0.0.1','[::1]']);
 if(env.MFA_TEST_DISPOSABLE==='1'){
  const site=new URL(env.NEXT_PUBLIC_SITE_URL||env.APP_URL);assert.ok([database,storage,site].every(url=>local.has(url.hostname)),'Disposable disposal target must be loopback');
  return{dbHost:database.hostname,projectRef:'disposable-local',healthOrigin:site.origin};
 }
 const site=new URL(env.NEXT_PUBLIC_SITE_URL||DISPOSAL_SITE);
 assert.equal(site.origin,DISPOSAL_SITE,'Disposal health site is not the reviewed production site');
 assert.equal(storage.origin,`https://${DISPOSAL_PROJECT}.supabase.co`,'Disposal API project mismatch');
 const direct=database.hostname===`db.${DISPOSAL_PROJECT}.supabase.co`;
 const pooled=database.hostname.endsWith('.pooler.supabase.com')&&decodeURIComponent(database.username)===`postgres.${DISPOSAL_PROJECT}`;
 assert.ok(direct||pooled,'Disposal DB project mismatch');
 return{dbHost:database.hostname,projectRef:DISPOSAL_PROJECT,healthOrigin:site.origin};
}
