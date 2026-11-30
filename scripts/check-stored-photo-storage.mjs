// Explicit local-only check against a real Storage API, never the repository's Storage fixture.
import fs from 'node:fs';import assert from 'node:assert/strict';import {randomUUID} from 'node:crypto';import {createClient} from '@supabase/supabase-js';import sharp from 'sharp';import {storedSharpPhoto} from '../src/lib/posts/stored-photo.ts';
if(process.env.MFA_REAL_STORAGE_DISPOSABLE!=='1')throw Error('disposable_real_storage_required');
const url=new URL(process.env.NEXT_PUBLIC_SUPABASE_URL);if(!['127.0.0.1','localhost','[::1]'].includes(url.hostname))throw Error('loopback_required');
const key=process.env.SUPABASE_SECRET_KEY;if(!key)throw Error('local_key_required');
const report={realStorage:true,newKindGateway:process.env.MFA_REAL_STORAGE_NEW_KEYS==='1',responses:[],pass:false};
const originalFetch=globalThis.fetch;
// Observe actual HTTP responses without substituting them or changing request headers.
globalThis.fetch=async(...args)=>{const r=await originalFetch(...args);const u=new URL(args[0] instanceof Request?args[0].url:args[0]);if(u.origin===url.origin&&u.pathname.includes('/storage/v1/')){const rec={method:args[1]?.method??'GET',status:r.status};if(!r.ok){const body=await r.clone().text();try{const d=JSON.parse(body);rec.error={statusCode:d.statusCode,error:d.error,message:typeof d.message==='string'?d.message.slice(0,160):undefined};}catch{rec.error='non_json';}}report.responses.push(rec);}return r;};
const db=createClient(url.href,key,{auth:{autoRefreshToken:false,persistSession:false}}),path=randomUUID()+'/'+randomUUID()+'/0.jpg';
try{
 const bucket=await db.storage.createBucket('media',{public:false});if(bucket.error&&!/already exists/i.test(bucket.error.message))throw Error('bucket_setup');
 const jpeg=await sharp({create:{width:32,height:32,channels:3,background:'#b54'}}).jpeg().toBuffer();
 const upload=await db.storage.from('media').upload(path,jpeg,{contentType:'image/jpeg',upsert:false});assert.equal(upload.error,null);
 const start=report.responses.length,headers={apikey:key,Authorization:'Bearer '+key};
 const bytes=await storedSharpPhoto(db,path,1080,headers,AbortSignal.timeout(10000));assert.equal(bytes.toString('ascii',8,12),'WEBP');
 const replies=report.responses.slice(start);assert.ok(replies.some(r=>r.status===404||r.status===400&&String(r.error?.statusCode)==='404'),'actual missing reply');
 const cached=await storedSharpPhoto(db,path,1080,headers,AbortSignal.timeout(10000));assert.deepEqual(bytes,cached);
 const before=report.responses.length;
 await assert.rejects(storedSharpPhoto(db,path,1200,{apikey:key,Authorization:'Bearer invalid-test-token'},AbortSignal.timeout(10000)));
 assert.equal(report.responses.length,before+1,'rejected authentication must not read original or upload');
 assert.ok([400,401,403].includes(report.responses.at(-1).status));
 report.pass=true;
}finally{globalThis.fetch=originalFetch;if(process.env.MFA_REAL_STORAGE_RECEIPT)fs.writeFileSync(process.env.MFA_REAL_STORAGE_RECEIPT,JSON.stringify(report,null,2),{mode:0o600});console.log(JSON.stringify(report));}
