import {computeCacheBustingSearchParam} from 'next/dist/shared/lib/router/utils/cache-busting-search-param.js';
import test from 'node:test';import assert from 'node:assert/strict';import{randomUUID}from'node:crypto';import{execFileSync}from'node:child_process';import fs from'node:fs';
import{createClient}from'@supabase/supabase-js';import{createServerClient}from'@supabase/ssr';
const origin=process.env.NEXT_PUBLIC_SUPABASE_URL,app=process.env.APP_URL??process.env.NEXT_PUBLIC_SITE_URL,sqlUrl=new URL(process.env.TEST_SQL_DATABASE_URL);
assert.equal(process.env.MFA_TEST_DISPOSABLE,'1');
for(const value of[origin,app,sqlUrl.toString()])assert.equal(new URL(value).hostname,'127.0.0.1');
assert.equal(sqlUrl.pathname,'/postgres');
const sql=s=>execFileSync('/usr/pgsql-17/bin/psql',['-XqAt','-v','ON_ERROR_STOP=1','--dbname',sqlUrl.toString()],{input:"begin;set local statement_timeout='3s';"+s+';commit;',encoding:'utf8',timeout:5000}).trim();
const admin=createClient(origin,process.env.SUPABASE_SECRET_KEY,{auth:{persistSession:false,autoRefreshToken:false}});
const checked=r=>{if(r.error)throw Error(r.error.message);return r.data;};
const translations=Object.fromEntries(['en','ja'].map(lang=>[lang,JSON.parse(fs.readFileSync(new URL('../../messages/'+lang+'.json',import.meta.url)))]));
test('actual signed-in missing people and lookup failure render existing localized HTML with404/503',async()=>{
 const tag=randomUUID().slice(0,8),password='Local-'+randomUUID()+'!',email='people_status_'+tag+'@example.com';let user,original;
 try{
  user=checked(await admin.auth.admin.createUser({email,password,email_confirm:true})).user;
  checked(await admin.from('profiles').insert({id:user.id,handle:'status_'+tag}));
  const jar=new Map(),db=createServerClient(origin,process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,{cookies:{getAll:()=>[...jar].map(([name,value])=>({name,value})),setAll:rows=>{for(const{name,value}of rows)jar.set(name,value);}}});
  checked(await db.auth.signInWithPassword({email,password}));
  const cookie=[...jar].map(([n,v])=>n+'='+v).join('; ');
  const request=async(lang,list='',rsc=false,expectedStatus=404)=>{
   const headers={cookie:cookie+'; lang='+lang,...(rsc?{RSC:'1'}:{})};
   if(rsc==='state'){headers['Next-Router-State-Tree']=encodeURIComponent(JSON.stringify(['',{}]));headers['Next-Router-Prefetch']='1';headers['Next-Url']='/search';}
   const url=new URL(app+'/people/missing_'+tag+list);
   if(rsc)url.searchParams.set('_rsc',await computeCacheBustingSearchParam(headers['Next-Router-Prefetch'],headers['Next-Router-Segment-Prefetch'],headers['Next-Router-State-Tree'],headers['Next-Url']));
   const response=await fetch(url,{headers,redirect:'manual',signal:AbortSignal.timeout(10000)});
   if(response.status!==expectedStatus){let redirect='none';const value=response.headers.get('location');if(value)try{const location=new URL(value,url);redirect=location.origin===url.origin&&location.pathname===url.pathname&&location.searchParams.has('_rsc')?'same-path-rsc':location.pathname==='/welcome'?'welcome':location.pathname==='/choose-handle'?'onboarding':'other';}catch{redirect='invalid';}console.log(JSON.stringify({phase:expectedStatus===404?'missing':'lookup-error',lang,list:!!list,rsc:rsc||'document',status:response.status,redirect}));}
   return response;
  };
  for(const lang of['en','ja'])for(const list of['','/followers'])for(const rsc of[false,true,'state']){
   const r=await request(lang,list,rsc),html=await r.text();
   assert.equal(r.status,404);assert.match(r.headers.get('content-type'),/text\/html/);assert.equal(r.headers.get('location'),null);assert.match(r.headers.get('cache-control'),/private.*no-store/);
   assert.ok(r.headers.getSetCookie().length);assert.ok(html.includes(translations[lang].errors.notFound));assert.ok(html.includes(translations[lang].errors.frontPage));assert.ok(html.includes('<html lang="'+lang+'"'));
   if(!list&&!rsc&&process.env.MFA_TEST_ARTIFACT_DIR)fs.writeFileSync(process.env.MFA_TEST_ARTIFACT_DIR+'/people-404-'+lang+'.html',html);
  }
  // Fault only the owned disposable RPC, retaining its descriptor and restoring
  // it before cleanup/full tests. No production fixture flag or bypass exists.
  original=sql("select pg_get_functiondef('public.social_person(text)'::regprocedure)");
  assert.match(original,/LANGUAGE plpgsql/);
  const broken=original.replace(/AS (\$[a-z_]*\$)[\s\S]*?\1/i,()=> "AS $function$BEGIN RAISE EXCEPTION 'PRIVATE_NATIVE_LOOKUP'; END;$function$");
  assert.notEqual(broken,original);sql(broken);
  for(const lang of['en','ja'])for(const rsc of[false,true,'state']){
   const r=await request(lang,'',rsc,503),html=await r.text();
   assert.equal(r.status,503);assert.match(r.headers.get('content-type'),/text\/html/);assert.equal(r.headers.get('location'),null);assert.match(r.headers.get('cache-control'),/private.*no-store/);
   assert.ok(r.headers.getSetCookie().length);assert.ok(html.includes(translations[lang].errors.pageFailure));assert.ok(html.includes(translations[lang].errors.tryAgain));assert.ok(html.includes('<html lang="'+lang+'"'));assert.doesNotMatch(html,/PRIVATE_NATIVE_LOOKUP|The person could not be loaded/);
   if(process.env.MFA_TEST_ARTIFACT_DIR)fs.writeFileSync(process.env.MFA_TEST_ARTIFACT_DIR+'/people-503-'+lang+'.html',html);
  }
 }finally{try{if(original)sql(original);}finally{if(user)checked(await admin.auth.admin.deleteUser(user.id));}}
});
