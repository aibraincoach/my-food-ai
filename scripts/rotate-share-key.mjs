// Run with node --import ./scripts/lib/server-only.mjs --import tsx.
import fs from'node:fs';import{spawn}from'node:child_process';import{createInterface}from'node:readline';import{parseEnv}from'node:util';import assert from'node:assert/strict';import{createHash}from'node:crypto';import{pathToFileURL}from'node:url';import{createShareCrypto}from'../src/lib/sharing/link-crypto.ts';
export async function rotateShareCopies(db,oldSource,newSource){
 assert.ok(oldSource&&newSource&&oldSource!==newSource,'Distinct old and new sources required');
 const oldKey=createShareCrypto(oldSource),newKey=createShareCrypto(newSource);
 await db.query("begin;set local lock_timeout='1s';set local statement_timeout='5s';lock table public.meal_share_links in exclusive mode;");
 try{
  const rows=await db.query("select coalesce(json_agg(row_to_json(x)order by post_id),'[]'::json)from(select post_id,secret_sha256,encrypted_secret,cipher_key_version from public.meal_share_links where encrypted_secret is not null order by post_id limit 10001 for update)x;");
  assert.ok(Array.isArray(rows)&&rows.length<=10000,'Unexpected rotation size; stop for a bounded packet');
  for(const row of rows){
   assert.match(row.post_id,/^[a-f0-9-]{36}$/);assert.match(row.secret_sha256,/^[a-f0-9]{64}$/);
   const secret=await oldKey.decryptShareSecret(row.post_id,row.encrypted_secret,row.cipher_key_version);
   assert.equal(createHash('sha256').update(secret).digest('hex'),row.secret_sha256,'Stored link hash mismatch');
   const next=await newKey.encryptShareSecret(row.post_id,secret);
   assert.equal(await newKey.decryptShareSecret(row.post_id,next.ciphertext,next.keyVersion),secret);
   assert.match(next.ciphertext,/^[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]{51}$/);
   await db.query(`update public.meal_share_links set encrypted_secret='${next.ciphertext}',cipher_key_version='v1' where post_id='${row.post_id}' and secret_sha256='${row.secret_sha256}';`);
  }
  const reread=await db.query("select coalesce(json_agg(row_to_json(x)order by post_id),'[]'::json)from(select post_id,secret_sha256,encrypted_secret,cipher_key_version from public.meal_share_links where encrypted_secret is not null order by post_id limit 10001)x;");
  assert.equal(reread.length,rows.length);
  for(let i=0;i<rows.length;i++){assert.equal(reread[i].post_id,rows[i].post_id);assert.equal(reread[i].secret_sha256,rows[i].secret_sha256);const plain=await newKey.decryptShareSecret(reread[i].post_id,reread[i].encrypted_secret,reread[i].cipher_key_version);assert.equal(createHash('sha256').update(plain).digest('hex'),rows[i].secret_sha256);}
  await db.query('commit;');return{pass:true,rotated:rows.length,hashesUnchanged:true,keyVersion:'v1'};
 }catch(error){await db.query('rollback;');throw error;}
}
function psql(env){
 const child=spawn('/usr/pgsql-17/bin/psql',['-XqAt','-v','ON_ERROR_STOP=1'],{env,stdio:['pipe','pipe','pipe']});
 const lines=createInterface({input:child.stdout}),pending=[];let value=[],failed=false;
 lines.on('line',line=>{if(line==='ROTATION_QUERY_END'){const item=pending.shift();if(item){try{item.resolve(value.length?JSON.parse(value.join('\n')):null);}catch{item.reject(new Error('Rotation database returned an invalid response.'));}}value=[];}else value.push(line);});
 child.stderr.on('data',()=>{}); // Never print server errors, SQL or stored copies.
 child.on('error',()=>fail());child.on('exit',code=>{if(code!==0||pending.length)fail();});
 function fail(){failed=true;for(const p of pending.splice(0))p.reject(new Error('Rotation database session failed; inspect private server logs.'));}
 return{query(sql){assert.ok(!failed&&pending.length===0);return new Promise((resolve,reject)=>{pending.push({resolve,reject});child.stdin.write(sql+"\n\\echo ROTATION_QUERY_END\n");});},close(){child.stdin.end();},kill(){child.kill('SIGTERM');}};
}
export async function main(file){
 process.umask(0o077);assert.ok(file,'Private configuration path required');const st=fs.statSync(file);assert.equal(st.uid,process.getuid());assert.equal(st.mode&0o077,0,'Private config must not be group/world readable');const c=parseEnv(fs.readFileSync(file,'utf8'));
 const db=psql({PATH:process.env.PATH,PGHOST:c.PGHOST,PGPORT:c.PGPORT??'5432',PGUSER:c.PGUSER,PGPASSWORD:c.PGPASSWORD,PGDATABASE:c.PGDATABASE,PGSSLMODE:c.PGSSLMODE??'require',PGCONNECT_TIMEOUT:'5',PGAPPNAME:'mfa-share-key-rotation'});
 const cap=setTimeout(()=>db.kill(),60000);try{const receipt=await rotateShareCopies(db,c.OLD_SUPABASE_SECRET_KEY,c.NEW_SUPABASE_SECRET_KEY);console.log(JSON.stringify(receipt));return receipt;}finally{clearTimeout(cap);db.close();}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)main(process.argv[2]).catch(()=>{console.error('Share key rotation failed. Keep the old server secret live; inspect private evidence before any retry.');process.exitCode=1;});
