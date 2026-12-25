import test from 'node:test';
import assert from 'node:assert/strict';
import {getPostCard} from '../src/lib/posts/feed.ts';
import {getCurrentItems} from '../src/lib/nutrition/totals.ts';
test('while a change is worked out the earlier numbers keep their place after the photos (#2019)',async()=>{
 const {toFeedPosts,retainCompleteItems}=await import('../src/lib/posts/feed.ts');
 const item={id:'item',post_id:'post',name:'Food',portion_grams:50,portion_text:'50g',source:'model',item_nutrition:{post_item_id:'item',calories:100,micronutrients:[]}};let items=[item];
 const row=status=>({id:'post',user_id:'me',status,eaten_at:'2026-10-27T12:00:00Z',created_at:'2026-10-27T12:00:00Z'});
 const client=status=>({auth:{getSession:async()=>({data:{session:null},error:null})},rpc:()=>({abortSignal:async()=>({data:null,error:null})}),from(table){
  const data=table==='posts'?row(status):table==='current_post_items'?items:table==='item_nutrition'?items.map(entry=>entry.item_nutrition):null;
  const q=new Proxy({},{get:(_,key)=>key==='then'?resolve=>Promise.resolve({data,error:null}).then(resolve):()=>q});return q;
 }});
 const kinds=post=>post.slides.map(slide=>slide.kind);
 for(const read of[async status=>getPostCard(client(status),'post'),async status=>(await toFeedPosts(client(status),[row(status)]))[0]]){
  for(const status of['queued','processing'])assert.deepEqual(kinds(await read(status)),['card'],status);
  assert.deepEqual(kinds(await read('failed')),[],'a failed one says so in words');
  items=[];assert.deepEqual(kinds(await read('queued')),[],'a new meal has no numbers yet');items=[item];
 }
 const post={id:'post',status:'queued',slides:[],previousItems:[item],mediaUnavailable:true};
 assert.deepEqual(kinds(retainCompleteItems({...post,status:'ready'},post)),['card'],'also when the photos could not be read');
});
test('feed and detail read current portion values identically and reject the old array',async()=>{
 const item={id:'item',name:'Food',portion_grams:50,portion_text:'50g',source:'model'};
 const row={post_item_id:'item',calories:100,protein_g:null,source_ref:'123',micronutrients:[{nutrientId:1008,nutrientName:'Energy',unitName:'KCAL',value:100,basis:'portion'}]};
 const client={rpc:()=>({abortSignal:async()=>({data:{modelCommentId:null,fingerprint:'fixture'},error:null})}),from(table){
  let ranged=false;
  const data=table==='posts'?{id:'post',status:'ready',eaten_at:'2026-10-27T12:00:00Z'}:['post_media','saved_meals'].includes(table)?null:table==='current_post_items'?[item]:[row];
  const q={select(columns){if(table==='item_nutrition')assert.ok(columns.includes('micronutrients')&&columns.includes('source_ref'));return q;},is(){return q;},or(filter){assert.equal(filter,'needs_input.is.null,status.eq.failed');return q;},eq(){return q;},order(){return q;},gte(){return q;},lte(){return q;},lt(){return q;},range(){ranged=true;return q;},limit(){return q;},in(){return q;},maybeSingle(){return q;},then(resolve){return Promise.resolve({data:ranged?[]:data,error:null}).then(resolve);}};return q;
 }};
 const card=await getPostCard(client,'post');const detail=await getCurrentItems(client,'post');
 assert.equal(card.items[0].calories,100);assert.equal(card.items[0].calories,detail[0].calories);
 assert.equal(card.items[0].protein_g,null);
 row.micronutrients=[{nutrientId:1008,nutrientName:'Energy',unitName:'KCAL',value:200}];
 await assert.rejects(getPostCard(client,'post'),/Stored nutrition format/);
 await assert.rejects(getCurrentItems(client,'post'),/Stored nutrition format/);
});

// #1103, rule 5: not_eaten_calories is read as stored; the original food is never read to work it out.
test('batch nutrition preserves post ownership and current portion values, and reads stored leftover calories in one request',async()=>{
 const {createClient}=await import('@supabase/supabase-js');
 const {getCurrentItemsForPosts}=await import('../src/lib/nutrition/totals.ts');
 const resolution={source:'selected',name:'Food A',matcherVersion:'fixture',reference:'173190',wine:{styleKey:'merlot',printedStyle:'Merlot',printedAbv:13,printedColour:null,abvSource:'printed',labelReadable:true}};
 const calls=[];const db=createClient('https://fixture.invalid','fixture',{global:{fetch:async input=>{
  const url=new URL(input instanceof Request?input.url:String(input));calls.push(url);
  if(url.pathname.endsWith('/post_items'))throw Error('the original food must not be read');
  return Response.json([{id:'a',post_id:'post-a',name:'Food A',portion_grams:50,not_eaten_grams:50,not_eaten_calories:100,supersedes:'parent',item_nutrition:{post_item_id:'a',calories:100,source_ref:'173190',resolution,micronutrients:[{nutrientId:1008,nutrientName:'Energy',unitName:'KCAL',value:100,basis:'portion'}]}},{id:'b',post_id:'post-b',name:'Food B',portion_grams:20,item_nutrition:null}]);
 }}});
 const result=await getCurrentItemsForPosts(db,['post-a','post-b']);
 assert.deepEqual(result.get('post-a')[0].resolution,resolution,'full batch readers retain wine resolution');
 assert.equal(calls[0].searchParams.get('select').split(/[(),]/).includes('resolution'),true,'full readers select resolution');
 assert.equal('item_nutrition' in result.get('post-a')[0],false,'embedded nutrition is not duplicated into the feed payload');assert.equal('post_id' in result.get('post-a')[0],false);
 assert.equal(result.get('post-a')[0].calories,100);assert.equal(result.get('post-a')[0].not_eaten_calories,100);
 assert.equal(result.get('post-b')[0].calories,null);assert.equal(result.get('post-b')[0].name,'Food B');
 assert.equal(calls.length,1);assert.equal(calls[0].searchParams.get('post_id'),'in.(post-a,post-b)');
});


test('only a matching analysis revision may retain previously read nutrition',async()=>{
 const {retainCompleteItems}=await import('../src/lib/posts/feed.ts');
 const previous={id:'meal',status:'ready',analysisFingerprint:'revision-a',items:[{id:'item',name:'Food',calories:100}]};
 const unavailable={...previous,items:[],itemsUnavailable:true};
 assert.deepEqual(retainCompleteItems(previous,unavailable).items,previous.items);
 assert.equal(retainCompleteItems(previous,unavailable).itemsUnavailable,true,'retained nutrition still exposes the failed read and keeps retrying');
 assert.deepEqual(retainCompleteItems(previous,{...unavailable,analysisFingerprint:'revision-b'}).items,[],'a changed revision cannot borrow stale totals');
 assert.deepEqual(retainCompleteItems(previous,{...unavailable,analysisFingerprint:null}).items,[]);
 assert.deepEqual(retainCompleteItems(previous,{...unavailable,itemsUnavailable:false}).items,[],'a successful empty read is genuine, not overwritten by history');
});

test('transient auxiliary failures retain known fields and recovery still applies genuine removals',async()=>{
 const {retainCompleteItems,hasUnavailableFields}=await import('../src/lib/posts/feed.ts');
 const prior={id:'meal',eaten_at:'2026-11-03T00:00:00Z',day:'2026-11-03',status:'ready',items:[],slides:[{id:'photo',url:'https://fixture.invalid/known',kind:'photo'}],photoUrl:'https://fixture.invalid/known',saved_meal_id:'saved',kind:'meal',dayHydration:{totalMl:100}};
 const incomplete={...prior,slides:[],photoUrl:null,saved_meal_id:null,dayHydration:undefined,mediaUnavailable:true,savedStateUnavailable:true,hydrationUnavailable:true};
 const kept=retainCompleteItems(prior,incomplete);
 assert.deepEqual(kept.slides.map(slide=>slide.kind),['photo','card']);assert.equal(kept.saved_meal_id,'saved');assert.equal(kept.dayHydration.totalMl,100);assert.equal(hasUnavailableFields(kept),true);
 const changedMedia=retainCompleteItems(prior,{...incomplete,expectedMediaIds:['new-photo']});
 assert.deepEqual(changedMedia.slides,[{url:'',kind:'card'}],'known removal must not revive an old image even when another signing read fails');
 const recovered=retainCompleteItems(kept,{...prior,slides:[],photoUrl:null,saved_meal_id:null,dayHydration:{totalMl:200},mediaUnavailable:false,savedStateUnavailable:false,hydrationUnavailable:false});
 assert.deepEqual(recovered.slides,[]);assert.equal(recovered.saved_meal_id,null);assert.equal(recovered.dayHydration.totalMl,200);assert.equal(hasUnavailableFields(recovered),false);
});

test('feed and refreshed photos keep small owner URLs without signing card bitmaps',async()=>{
 const {createClient}=await import('@supabase/supabase-js');const {toFeedPosts}=await import('../src/lib/posts/feed.ts');
 const uuid=n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
 const owner=uuid(99),posts=[1,2].map(n=>({id:uuid(n),user_id:owner,caption:'Food',eaten_at:'2026-11-03T00:00:00Z',created_at:'2026-11-03T00:00:00Z',status:'queued'}));
 const media=[{id:uuid(10),post_id:posts[0].id,kind:'photo',position:0},{id:uuid(11),post_id:posts[0].id,kind:'photo',position:1},{id:uuid(12),post_id:posts[0].id,kind:'card',position:2},{id:uuid(13),post_id:posts[1].id,kind:'photo',position:0}].map(m=>({...m,storage_path:`${owner}/${m.post_id}/${m.kind==='card'?'card.png':m.id+'.jpg'}`,not_eaten:false}));
 const signed=[];
 const db=createClient('https://all-photos.invalid','fixture',{global:{fetch:async(input,init)=>{
  const url=new URL(input instanceof Request?input.url:String(input));
  if(url.pathname.endsWith('/posts'))return Response.json(posts[0]);
  if(url.pathname.endsWith('/post_media')){assert.equal(url.searchParams.get('kind'),'eq.photo');const photos=media.filter(m=>m.kind==='photo');return Response.json(url.searchParams.get('post_id')?.startsWith('eq.')?photos.filter(m=>m.post_id===posts[0].id):photos);}
  if(url.pathname.endsWith('/saved_meals'))return Response.json([]);
  if(url.pathname.endsWith('/object/sign/media')){const body=JSON.parse(init.body);signed.push(...body.paths);return Response.json(body.paths.map(path=>({path,signedURL:'/object/sign/media/'+path+'?token=fixture'})));}
  throw Error('Unexpected fixture request '+url.pathname);
 }}});
 // This card-signing fixture uses the authenticated viewer, as the real caller does.
 db.auth.getSession=async()=>({data:{session:{user:{id:owner},access_token:'h.'+Buffer.from(JSON.stringify({sub:owner})).toString('base64url')+'.s'}},error:null});
 const batch=await toFeedPosts(db,posts);
 for(const post of batch)for(const slide of post.slides.filter(s=>s.kind==='photo'))assert.equal(slide.url,`/api/media/feed/${owner}/${post.id}/${slide.id}/sharp-v2-1080.webp`);
 assert.deepEqual(signed,[],'no human card bitmap is signed');
 assert.deepEqual(batch.map(post=>post.slides.filter(slide=>slide.kind==='card').length),[0,0],'an old stored card row is ignored; a meal still being worked out has no numbers slide');
 assert.deepEqual((await toFeedPosts(db,posts.map(post=>({...post,status:'failed'})))).flatMap(post=>post.slides.filter(slide=>slide.kind==='card')),[],'nor has a failed one');
 const refreshed=await getPostCard(db,posts[0].id);
 assert.deepEqual(refreshed.slides.filter(s=>s.kind==='photo').map(s=>s.url),batch[0].slides.filter(s=>s.kind==='photo').map(s=>s.url),'realtime refresh cannot restore the old large Storage paths');
});

test('a nutrition read the database rejects is one request and fails visibly',async()=>{
 const {createClient}=await import('@supabase/supabase-js');
 const {getCurrentItemsForPosts,getCurrentItems}=await import('../src/lib/nutrition/totals.ts');
 const calls=[];const db=createClient('https://fixture.invalid','fixture',{global:{fetch:async input=>{calls.push(new URL(input instanceof Request?input.url:String(input)));
  return Response.json({code:'42703',message:'column current_post_items.not_eaten_calories does not exist'},{status:400});}}});
 await assert.rejects(()=>getCurrentItemsForPosts(db,['post-a']),/Current meal nutrition could not be read/);
 assert.equal(calls.length,1);assert.match(calls[0].searchParams.get('select'),/not_eaten_calories/);
 await assert.rejects(()=>getCurrentItems(db,'post-a'),/Current items could not be read/);
 assert.equal(calls.length,2);assert.match(calls[1].searchParams.get('select'),/not_eaten_calories/);
});

test('single-meal leftover nutrition uses the stored value without reading its original food',async()=>{
 const {createClient}=await import('@supabase/supabase-js');
 const {getCurrentItems}=await import('../src/lib/nutrition/totals.ts');
 const calls=[];const db=createClient('https://fixture.invalid','fixture',{global:{fetch:async input=>{
  const url=new URL(input instanceof Request?input.url:String(input));calls.push(url.pathname);
  if(url.pathname.endsWith('/post_items'))throw Error('the original food must not be read');
  if(url.pathname.endsWith('/current_post_items'))return Response.json([{id:'leftover',name:'Rice',portion_grams:50,not_eaten_grams:50,not_eaten_calories:null,supersedes:'original',source:'model'}]);
  if(url.pathname.endsWith('/item_nutrition'))return Response.json([{post_item_id:'leftover',calories:100,micronutrients:[]}]);
  throw Error('Unexpected request '+url.pathname);
 }}});
 const rows=await getCurrentItems(db,'meal');
 assert.equal(rows[0].not_eaten_calories,null,'an explicitly unknown stored value stays unknown');
 assert.deepEqual(calls,['/rest/v1/current_post_items','/rest/v1/item_nutrition']);
});
