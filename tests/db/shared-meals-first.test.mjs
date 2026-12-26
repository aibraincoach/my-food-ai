// #2019: a shared meal is seen, liked and answered at once. Its numbers and its photo each follow by their own rule.
import test from 'node:test';import assert from 'node:assert/strict';import {execFileSync} from 'node:child_process';import {randomUUID,createHash} from 'node:crypto';
const url=process.env.TEST_SQL_DATABASE_URL;assert.ok(url&&process.env.MFA_TEST_DISPOSABLE==='1','Disposable database required');
assert.ok(['localhost','127.0.0.1','::1'].includes(new URL(url).hostname));
const run=body=>execFileSync('/usr/pgsql-17/bin/psql',['-XqAt','--dbname',url,'-v','ON_ERROR_STOP=1'],{input:`begin;set local statement_timeout='10s';\n${body}\nrollback;`,encoding:'utf8',timeout:20000}).trim();
const as=id=>`reset role;set local role ${id?'authenticated':'anon'};select set_config('request.jwt.claims','${id?JSON.stringify({sub:id,role:'authenticated'}):'{}'}',true) \\g /dev/null\n`;
const say=(name,expression)=>`select json_build_object('k','${name}','v',${expression});`;
const read=(sql)=>Object.fromEntries(run(sql).split('\n').filter(line=>line.startsWith('{')).map(line=>JSON.parse(line)).map(({k,v})=>[k,v]));
const STATES=['queued','processing','needs_input','failed','ready'];
const people=()=>{const owner=randomUUID(),follower=randomUUID(),stranger=randomUUID(),tag=owner.slice(0,8);
 return{owner,follower,stranger,handle:`smf_${tag}`,sql:[[owner,`smf_${tag}`],[follower,`smg_${tag}`],[stranger,`smh_${tag}`]].map(([id,handle])=>`insert into auth.users(id)values('${id}');insert into public.profiles(id,handle)values('${id}','${handle}')on conflict(id)do update set handle=excluded.handle;`).join('')
  +`insert into public.follows(follower_id,followee_id,status)values('${follower}','${owner}','accepted');`};};
const meal=(owner,{status='queued',visibility='everyone',photos=[],items=0,ago=1}={})=>{const id=randomUUID(),media=photos.map(()=>randomUUID());
 let sql=`insert into public.posts(id,user_id,caption,status,visibility,eaten_at,fail_reason,needs_input)values('${id}','${owner}','Words of the meal','${status}','${visibility}',now()-interval '${ago} minutes',${status==='failed'?"'Secret error'":'null'},${status==='needs_input'?`'{"question":"Secret question?","short":"Clarification needed","options":[]}'`:'null'});`;
 photos.forEach((state,i)=>{sql+=`insert into public.post_media(id,post_id,kind,storage_path,position,width,height)values('${media[i]}','${id}','photo','${owner}/${media[i]}.jpg',${i},800,600);`;
  if(state==='legacy')sql+=`delete from public.post_photo_screens where media_id='${media[i]}';`;
  else sql+=`insert into public.post_photo_screens(media_id,post_id)values('${media[i]}','${id}')on conflict(media_id)do nothing;update public.post_photo_screens set verdict='${{passed:'none',refused:'nudity',released:'nudity',waiting:'pending'}[state]}',released=${state==='released'},source_sha256=${state==='waiting'?'null':`repeat('a',64)`} where media_id='${media[i]}';`;});
 for(let i=0;i<items;i++){const item=randomUUID();sql+=`insert into public.post_items(id,post_id,name,source)values('${item}','${id}','Rice','model');insert into public.item_nutrition(post_item_id,calories)values('${item}',210);`;}
 return{id,media,sql};};
const feed=id=>`coalesce((select c from public.read_social_cards('${id}')c),'null')`,front=id=>`coalesce((select c from public.read_public_meals(array['${id}'::uuid])c),'null')`;

test('a follower, someone signed out and a stranger see a shared meal in every state; nobody else does',()=>{
 const p=people();let sql=p.sql;const meals=[];
 for(const status of STATES)for(const visibility of ['everyone','followers','only_me']){const m=meal(p.owner,{status,visibility,photos:['passed']});meals.push({...m,status,visibility});sql+=m.sql;}
 for(const [who,id] of [['follower',p.follower],['stranger',p.stranger]]){sql+=as(id);for(const m of meals)sql+=say(`${who} ${m.status} ${m.visibility}`,`(${feed(m.id)})::jsonb<>'null'`);}
 sql+=as(null);for(const m of meals)sql+=say(`out ${m.status} ${m.visibility}`,`(${front(m.id)})::jsonb<>'null'`);
 const seen=read(sql);
 for(const {status,visibility} of meals){assert.equal(seen[`follower ${status} ${visibility}`],visibility!=='only_me',`follower ${status} ${visibility}`);
  for(const who of ['stranger','out'])assert.equal(seen[`${who} ${status} ${visibility}`],visibility==='everyone',`${who} ${status} ${visibility}`);}
});
test('every list of other people\'s meals holds an unfinished one: feed, front page, profile, Discover, suggestions and counts',()=>{
 const p=people();let sql=p.sql;const ids=STATES.map((status,i)=>{const m=meal(p.owner,{status,photos:['passed'],ago:i+1});sql+=m.sql;return m.id;});
 const typed=meal(p.owner,{status:'queued',ago:9});sql+=typed.sql;
 sql+=as(p.follower)+say('feed',`(select json_agg(c->>'id')from public.read_social_cards(p_author_handle=>'${p.handle}')c)`)+say('profile',`(select json_agg(c->>'id')from public.read_profile_cards('${p.handle}')c)`)+say('counts',`(select meals from public.social_counts('${p.handle}'))`);
 sql+=as(p.stranger)+say('profile2',`(select json_agg(c->>'id')from public.read_profile_cards('${p.handle}')c)`)+say('counts2',`(select meals from public.social_counts('${p.handle}'))`)+say('suggested',`exists(select 1 from public.public_follow_suggestions()c where c->>'handle'='${p.handle}')`);
 sql+=as(null)+say('person',`(select meals from public.read_public_profile_person('${p.handle}'))`)+'reset role;'
  +say('discover',`(select json_agg(id)from public.discover_eligible_meals() where owner_id='${p.owner}')`);
 const got=read(sql),sorted=list=>[...(list??[])].sort(),all=sorted([...ids,typed.id]);
 for(const key of ['feed','profile','profile2'])assert.deepEqual(sorted(got[key]),all,key);
 assert.deepEqual([got.counts,got.counts2,got.person],[6,6,6]);assert.equal(got.suggested,true);assert.deepEqual(sorted(got.discover),sorted(ids),'Discover shows photos, so a typed meal stays out as before');
});
test('others get one word about the numbers, never the question, the error or the state behind it',()=>{
 const p=people();let sql=p.sql;const cases=[['queued',0,'coming'],['processing',0,'coming'],['processing',1,'updating'],['queued',1,'updating'],['needs_input',0,'none'],['failed',0,'none'],['failed',1,'ready'],['needs_input',1,'ready'],['ready',1,'ready']].map(([status,items,word])=>{const m=meal(p.owner,{status,items});sql+=m.sql;return{...m,status,items,word};});
 sql+=as(p.follower);for(const c of cases)sql+=say('f'+c.id,feed(c.id));sql+=as(null);for(const c of cases)sql+=say('o'+c.id,front(c.id));
 const got=read(sql);
 for(const c of cases)for(const from of ['f','o']){const card=got[from+c.id],label=`${from} ${c.status} ${c.items}`;assert.equal(card.numbers,c.word,label);assert.equal(card.items.length,c.items,label);
  assert.doesNotMatch(JSON.stringify(card),/Secret|needs_input|fail|queued|processing/,label);if(c.items)assert.equal(card.items[0].calories,210,'the numbers from before stay');}
});
test('each photo follows its own check: only a passed, released or older photo has an address, and the meal stays',()=>{
 const p=people(),m=meal(p.owner,{status:'processing',photos:['waiting','refused','released','passed','legacy']});let sql=p.sql+m.sql;
 const refused=meal(p.owner,{status:'ready',items:1,photos:['refused']});sql+=refused.sql;const stuck=meal(p.owner,{status:'failed',photos:['waiting']});sql+=stuck.sql;
 sql+=as(p.follower)+say('card',feed(m.id))+say('refused',feed(refused.id))+say('stuck',feed(stuck.id))+as(null)+say('front',front(m.id))+'reset role;';
 for(const [i,media] of m.media.entries())sql+=say(`serve${i}`,`public.read_photo_screen('${m.id}','${media}','${p.follower}') is not null`)+say(`own${i}`,`public.read_photo_screen('${m.id}','${media}','${p.owner}') is not null`);
 sql+=say('discover',`(select json_agg(id)from public.discover_eligible_meals() where owner_id='${p.owner}')`);
 const got=read(sql);
 for(const card of [got.card,got.front]){assert.equal(card.photos.length,3);m.media.slice(0,2).forEach(media=>assert.ok(!JSON.stringify(card).includes(media),'no trace of a held photo'));assert.deepEqual(card.pending_photos,[{width:800,height:600}]);}
 assert.deepEqual(m.media.map((_,i)=>got[`serve${i}`]),[false,false,true,true,true],'asked for by address');assert.ok(m.media.every((_,i)=>got[`own${i}`]),'the owner sees all of theirs');
 assert.deepEqual([got.refused.photos,got.refused.pending_photos,got.refused.caption],[[],[],'Words of the meal'],'a refused photo leaves a typed meal');
 assert.deepEqual(got.stuck.pending_photos,[],'no frame waits for a check that isn\'t running');assert.deepEqual(got.discover,[m.id],'Discover needs a photo that may be shown');
});
test('a meal we took down or its owner deleted is gone for everyone else, photo and words',()=>{
 const p=people(),down=meal(p.owner,{photos:['passed']}),gone=meal(p.owner,{photos:['passed']});
 const got=read(p.sql+down.sql+gone.sql+`insert into public.photo_screen_decisions(actor_id,post_id,media_id,generation,source_sha256,action,verdict,inspection_id)values('${p.owner}','${down.id}','${down.media[0]}','${randomUUID()}',repeat('a',64),'remove','violence','${randomUUID()}');update public.posts set deleted_at=now()where id='${gone.id}';`
  +as(p.follower)+say('down',feed(down.id))+say('gone',feed(gone.id))+say('view',`public.can_view_post('${down.id}')`)+'reset role;'+say('photo',`public.read_photo_screen('${down.id}','${down.media[0]}','${p.follower}') is not null`));
 assert.deepEqual(got,{down:null,gone:null,view:false,photo:false});
});
test('a like and a reply work on a typed meal nobody has worked on yet, and the owner is told',()=>{
 const p=people(),m=meal(p.owner,{status:'queued',visibility:'followers'});
 const got=read(p.sql+m.sql+as(p.follower)+`select public.set_meal_like('${m.id}',true) \\g /dev/null\nselect public.add_meal_reply('${m.id}','Looks good') \\g /dev/null\n`
  +say('mine',`(select json_build_array(like_count,comment_count,liked_by_me)from public.read_meal_engagement(array['${m.id}'::uuid]))`)+as(p.owner)+say('told',`(select count(*)from public.read_meal_activity())`));
 assert.deepEqual(got.mine,[1,1,true]);assert.ok(got.told>=1);
});
test('a share code, a private link and the map take a meal before its numbers',()=>{
 const p=people(),m=meal(p.owner,{status:'processing',photos:['passed','waiting']}),hash=createHash('sha256').update(m.id).digest('hex');
 const got=read(p.sql+m.sql+`insert into public.post_locations(post_id,lat,lng)values('${m.id}',3.1,101.6);`+say('link',`public.replace_meal_share_link('${m.id}','${p.owner}','${hash}','${'a'.repeat(16)}.${'b'.repeat(51)}','v1',true)`)+say('opened',`public.read_meal_share_link('${hash}')`)
  +as(null)+say('code',`public.resolve_public_meal_share((select share_code from public.read_public_meals(array['${m.id}'::uuid])c,lateral(select c->>'share_code' as share_code)x))='${m.id}'`)+as(p.owner)+say('map',`public.set_post_show_on_map('${m.id}',true)`));
 assert.equal(got.link,true);assert.equal(got.code,true);assert.equal(got.map,true);assert.equal(got.opened.numbers,'coming');assert.equal(got.opened.photos.length,1);assert.equal(got.opened.pending_photos.length,1);
});
test('a link to a whole meal says ready only when every part has its numbers',()=>{
 const p=people();
 for(const [states,word] of [[['ready','failed'],'none'],[['ready','queued'],'coming'],[['failed','queued'],'coming'],[['ready','ready'],'ready']]){
  const a=meal(p.owner,{status:'ready',items:1,photos:['passed'],ago:3}),b=meal(p.owner,{status:'ready',items:states[1]==='ready'?1:0,photos:['passed'],ago:2}),hash=createHash('sha256').update(a.id).digest('hex');
  const place=[a,b].map(m=>`insert into public.post_locations(post_id,lat,lng)values('${m.id}',35.6812,139.7671);`).join('');
  const got=read(p.sql+a.sql+b.sql+place+as(p.owner)+`create temp table made on commit drop as select (public.group_meals(array['${a.id}','${b.id}']::uuid[],'UTC')->>'group_id')::uuid as id;reset role;`
   +[a,b].map((m,i)=>`update public.posts set status='${states[i]}',fail_reason=${states[i]==='failed'?"'Secret error'":'null'} where id='${m.id}';`).join('')
   +say('link',`public.replace_meal_group_share_link((select id from made),'${p.owner}','${hash}','${'a'.repeat(16)}.${'b'.repeat(51)}','v1',true)`)+say('opened',`public.read_meal_share_link('${hash}')`));
  assert.equal(got.link,true);assert.equal(got.opened.numbers,word,states.join(' and '));assert.equal(got.opened.photos.length,2);
 }
});
test('a photo that may not be shown is named nowhere: not in the previews of a person, not beside a reply',()=>{
 const p=people(),m=meal(p.owner,{status:'ready',items:1,photos:['waiting','passed']}),[held,shown]=m.media;
 const reply=(media,body)=>`insert into public.post_replies(post_id,user_id,body,media_id)values('${m.id}','${p.owner}','${body}','${media}');`;
 const tryReply=(name,media)=>`do $$begin perform public.add_meal_reply('${m.id}','About this photo','${media}');perform set_config('t.${name}','taken',true);exception when sqlstate '22023' then perform set_config('t.${name}','refused',true);end$$;`+say(name,`current_setting('t.${name}')`);
 const answers=`(select json_agg(json_build_array(body,media_id)order by body)from public.read_meal_replies('${m.id}',null,null,10))`,ids=`(select json_agg(x)from public.read_meal_reply_media_ids('${m.id}')x)`;
 const got=read(p.sql+m.sql+`update public.post_media set photo_secret=repeat('${'a'}',32) where post_id='${m.id}';`+reply(held,'a')+reply(shown,'b')
  +as(null)+say('people',`(select photos from public.discover_people(null,null,12) where handle='${p.handle}')`)+as(p.follower)+say('replies',answers)+say('ids',ids)+tryReply('onHeld',held)+tryReply('onShown',shown)+as(p.owner)+say('ownReplies',answers));
 assert.deepEqual(got.people,[`/p/${shown}_${'a'.repeat(32)}_v2_320.webp`]);
 assert.deepEqual(got.replies,[['a',null],['b',shown]]);assert.deepEqual(got.ids,[shown]);assert.deepEqual([got.onHeld,got.onShown],['refused','taken']);
 assert.deepEqual(got.ownReplies.slice(0,1),[['About this photo',shown]]);assert.ok(got.ownReplies.some(([body,media])=>body==='a'&&media===held),'the owner sees which photo they meant');
});
test('the owner sees their waiting photo once, not also as an empty frame',()=>{
 const p=people(),m=meal(p.owner,{status:'processing',photos:['waiting']}),card=read(p.sql+m.sql+as(p.owner)+say('card',feed(m.id))).card;
 assert.equal(card.photos.length,1);assert.deepEqual(card.pending_photos,[]);
});
