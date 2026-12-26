// A stand-in for the sign-in service: made-up people only.
import http from 'node:http';
const people=new Map([['mika@example.com',{id:'00000001-0000-4000-8000-000000000001',password:'correct-horse',handle:'mika'}]]);let down=false,limit=false;const log=[];
const b=o=>Buffer.from(JSON.stringify(o)).toString('base64url');
// The password 'from-a-reset-link' stands for having opened the emailed link.
const session=(id,email,amr=[])=>{const exp=Math.floor(Date.now()/1000)+3600;return {access_token:`${b({alg:'HS256',typ:'JWT'})}.${b({sub:id,email,role:'authenticated',aud:'authenticated',exp,amr,session_id:id})}.c2ln`,token_type:'bearer',expires_in:3600,expires_at:exp,refresh_token:'r-'+id,user:{id,email,aud:'authenticated',role:'authenticated',app_metadata:{},user_metadata:{},identities:[],created_at:new Date().toISOString()}};};
http.createServer(async(q,r)=>{let s='';for await(const c of q)s+=c;const u=new URL(q.url,'http://x'),j=(c,o)=>{r.writeHead(c,{'content-type':'application/json'});r.end(JSON.stringify(o));};
 if(u.pathname==='/set'){down=u.searchParams.get('down')==='1';limit=u.searchParams.get('limit')==='1';return j(200,log.splice(0));}
 log.push(q.method+' '+u.pathname);let body={};try{body=JSON.parse(s||'{}');}catch{}
 const who=()=>{try{return JSON.parse(Buffer.from(q.headers.authorization.split('.')[1],'base64url'));}catch{return null;}};
 if(u.pathname.startsWith('/auth/')&&down)return j(503,{msg:'down'});
 if(u.pathname.startsWith('/auth/')&&limit&&q.method==='POST')return j(429,{code:429,error_code:'over_request_rate_limit',msg:'slow down'});
 if(u.pathname==='/auth/v1/token'){await new Promise(f=>setTimeout(f,300));const p=people.get(body.email),link=body.password==='from-a-reset-link';return p&&(link||p.password===body.password)?j(200,session(p.id,body.email,link?[{method:'recovery',timestamp:Math.floor(Date.now()/1000)}]:[])):j(400,{code:400,error_code:'invalid_credentials',msg:'Invalid login credentials'});}
 if(u.pathname==='/auth/v1/signup'){if(people.has(body.email))return j(422,{code:422,error_code:'user_already_exists',msg:'User already registered'});const id='00000002-0000-4000-8000-'+String(people.size).padStart(12,'0');people.set(body.email,{id,password:body.password});return j(200,session(id,body.email));}
 if(u.pathname==='/auth/v1/user'){const w=who();return w?.email?j(200,session(w.sub,w.email).user):j(401,{code:401,error_code:'no_authorization',msg:'no'});}
 if(u.pathname==='/auth/v1/logout'){r.writeHead(204);return r.end();}
 if(u.pathname==='/auth/v1/recover')return j(200,{});
 if(u.pathname==='/rest/v1/profiles'){if(q.method==='POST')return body.handle==='taken'?j(409,{code:'23505',message:'dup'}):(people.set('h:'+body.id,body),j(201,null));
  const id=(u.searchParams.get('id')??'').slice(3),p=[...people.values()].find(p=>p.id===id&&p.handle);return j(200,p?[{id,handle:p.handle}]:[]);}
 return j(200,[]);
}).listen(Number(process.env.PORT??61440),'127.0.0.1');
