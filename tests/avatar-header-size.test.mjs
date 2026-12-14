import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import * as mediaTypes from '../src/lib/media/store/types.ts';
import sharp from 'sharp';
import * as avatar from '../src/lib/profile/avatar-url.ts';
import * as encoder from '../src/lib/profile/avatar.ts';
const owner='11111111-1111-4111-8111-111111111111',media='33333333-3333-4333-8333-333333333333';
function load(file,imports){const exports={};vm.runInNewContext(ts.transpileModule(readFileSync(new URL('../src/'+file,import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText,{exports,Buffer,Blob,crypto,Response,Request,URL,require:name=>{assert.ok(imports[name],name);return imports[name];}});return exports;}
test('one current size definition stores384/96 while legacy256 remains readable',()=>{
 assert.deepEqual([...avatar.AVATAR_VARIANTS],[384,96]);assert.equal(avatar.pickAvatarVariant(96),384);assert.equal(avatar.pickAvatarVariant(32),96);assert.equal(avatar.pickAvatarVariant(44),96);assert.equal(avatar.pickAvatarVariant(88),384);assert.equal(avatar.pickAvatarVariant(84),384);
 assert.equal(avatar.parseAvatarVariant('384.webp'),384);assert.equal(avatar.parseAvatarVariant('256.webp'),256);assert.equal(avatar.parseAvatarVariant('original.jpg'),null);
});
for(const dual of [false,true])test(`upload publishes only384/96 and size metadata after both writes (${dual?'dual':'supabase'})`,async()=>{
 const writes=[],events=[],q={select(){return q;},eq(){return q;},maybeSingle:async()=>({data:null,error:null}),update(value){events.push({update:value});return q;},then(resolve){return Promise.resolve({error:null}).then(resolve);}};
 const db={auth:{getUser:async()=>({data:{user:{id:owner}}})},from:()=>q};
 const route=load('app/api/profile/avatar/route.ts',{'@/lib/supabase/server':{createClient:async()=>db},'@/lib/supabase/admin':{createAdminClient:()=>({rpc:async(name,args)=>{assert.equal(name,'set_avatar_with_cleanup');events.push({rpc:args});return{error:null};}})},'next/server':{NextResponse:{json:Response.json}},'@/lib/profile/avatar':encoder,'@/lib/media/store/write-server':{mediaDualWriteEnabled:()=>dual,userWriteMediaStore:async()=>({put:async(path,body,options)=>{writes.push({path,body,options});events.push('put');return{error:null};},remove:async()=>{assert.fail('successful new upload needs no cleanup');}})}});
 const source=await sharp({create:{width:1024,height:768,channels:3,background:'#2468ab'}}).jpeg().toBuffer(),form=new FormData();form.set('photo',new Blob([source]),'avatar.jpg');
 const response=await route.POST(new Request('https://app.test/api/profile/avatar',{method:'POST',body:form}));assert.equal(response.status,200);const {avatar_media_id:id}=await response.json();
 assert.deepEqual(writes.map(row=>row.path),avatar.AVATAR_VARIANTS.map(size=>avatar.avatarStoragePath(owner,id,size)));
 assert.ok(writes.every(row=>row.options.upsert===false),'fresh avatar paths use create-only writes');
 for(let i=0;i<2;i++){const meta=await sharp(writes[i].body).metadata();assert.equal(meta.width,avatar.AVATAR_VARIANTS[i]);assert.equal(meta.height,avatar.AVATAR_VARIANTS[i]);assert.equal(meta.format,'webp');}
 assert.deepEqual(events.slice(0,2),['put','put']);assert.equal(events.length,3);
 assert.equal(dual?events[2].rpc.p_large_px:events[2].update.avatar_large_px,384);
 if(!dual)assert.equal(events[2].update.avatar_size_media_id,id,'size certification is published with its media identity');
});
for(const [largePx,binding,expectedSize] of [[256,null,256],[384,media,384],[384,owner,256],[384,null,256]])for(const publicRoute of [false,true])test(`${publicRoute?'capability':'private'} header with size${largePx} binding${binding??'none'} selects${expectedSize} without probing`,async()=>{
 const source=await sharp({create:{width:expectedSize,height:expectedSize,channels:3,background:'#2468ab'}}).webp().toBuffer(),paths=[];
 const q={select(){return q;},eq(){return q;},maybeSingle:async()=>({data:{id:owner,avatar_media_id:media,avatar_large_px:largePx,avatar_size_media_id:binding},error:null})};const db={auth:{getClaims:async()=>({data:{claims:{sub:owner}}})},from:()=>q};
 const store={download:async path=>{paths.push(path);return{data:new Blob([source]),error:null};}};
 const route=load(publicRoute?'app/a/[file]/route.ts':'app/api/media/avatar/[owner]/[media]/[variant]/route.ts',{'@/lib/media/store/types':mediaTypes,'@/lib/supabase/server':{createClient:async()=>db},'@/lib/supabase/admin':{createAdminClient:()=>db},'@/lib/auth/admin-access':{adminRequestAllowed:async()=>false},'@/lib/profile/avatar-url':avatar,'@/lib/media/store/read-server':{downloadAuthorizedAvatar:(_db,path)=>store.download(path)}});
 const invoke=size=>publicRoute?route.GET(new Request(`https://app.test/a/${media}_${'a'.repeat(32)}.webp?size=${size}`),{params:Promise.resolve({file:`${media}_${'a'.repeat(32)}.webp`})}):route.GET(new Request(`https://app.test/api/media/avatar/${owner}/${media}/${size}.webp`),{params:Promise.resolve({owner,media,variant:size+'.webp'})});
 const response=await invoke(384);assert.equal(response.status,200);assert.deepEqual(Buffer.from(await response.arrayBuffer()),source);assert.deepEqual(paths,[avatar.avatarStoragePath(owner,media,expectedSize)]);
 paths.length=0;assert.equal((await invoke(96)).status,200);assert.deepEqual(paths,[avatar.avatarStoragePath(owner,media,96)]);
});
test('Avatar renders header384 and small96 requests for private and capability routes',()=>{
 const jsx=(type,props)=>({type,props});const Component=load('components/Avatar.tsx',{'react/jsx-runtime':{jsx},'@/lib/profile/avatar-url':avatar}).default;
 for(const sizePx of [96,88,84,44,32])for(const publicUrl of [undefined,`/a/${media}_${'a'.repeat(32)}.webp`]){const image=Component({userId:owner,mediaId:media,handle:'owner',sizePx,publicUrl}),size=sizePx>=84?384:96;assert.equal(image.props.src,publicUrl?publicUrl+'?size='+size:avatar.avatarMediaUrl(owner,media,size));}
});
// #1744 (Perplexity 47c973f5): a store outage is 503, never a cacheable 404.
for(const publicRoute of [false,true])for(const [kind,status] of [['missing',404],['denied',404],['failed',503]])test(`${publicRoute?'capability':'private'} avatar read error ${kind} answers ${status}`,async()=>{
 const q={select(){return q;},eq(){return q;},maybeSingle:async()=>({data:{id:owner,avatar_media_id:media,avatar_large_px:384,avatar_size_media_id:media},error:null})};const db={auth:{getClaims:async()=>({data:{claims:{sub:owner}}})},from:()=>q};
 const route=load(publicRoute?'app/a/[file]/route.ts':'app/api/media/avatar/[owner]/[media]/[variant]/route.ts',{'@/lib/media/store/types':mediaTypes,'@/lib/supabase/server':{createClient:async()=>db},'@/lib/supabase/admin':{createAdminClient:()=>db},'@/lib/auth/admin-access':{adminRequestAllowed:async()=>false},'@/lib/profile/avatar-url':avatar,'@/lib/media/store/read-server':{downloadAuthorizedAvatar:async()=>({data:null,error:new mediaTypes.MediaFailure(kind,'test')})}});
 const response=publicRoute?await route.GET(new Request(`https://app.test/a/${media}_${'a'.repeat(32)}.webp?size=384`),{params:Promise.resolve({file:`${media}_${'a'.repeat(32)}.webp`})}):await route.GET(new Request(`https://app.test/api/media/avatar/${owner}/${media}/384.webp`),{params:Promise.resolve({owner,media,variant:'384.webp'})});
 assert.equal(response.status,status);
});
