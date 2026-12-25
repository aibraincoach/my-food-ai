// #2019: someone else's meal is there before its numbers, and never as 0 calories.
import test from 'node:test';import assert from 'node:assert/strict';
const {numbersOf,hasNumbers,groupNumbers,groupedParts,forPage,takesUnfinished}=await import('../src/lib/social/shared-numbers.ts');
const {socialCardPost}=await import('../src/lib/social/card.ts');
const item={id:'i',name:'Rice',calories:210,micronutrients:[]},photo={url:'/p/x_1080.webp',width:8,height:6,not_eaten:false};
const card=(numbers,more={})=>({id:numbers,handle:'a',avatar_url:null,eaten_at:'2026-12-25T12:00:00Z',caption:'Lunch',visibility:'everyone',photos:[photo],items:[],...(numbers?{numbers}:{}),...more});
test('a card from an older database, or with an unknown word, is a finished meal',()=>{assert.equal(numbersOf({}),'ready');assert.equal(numbersOf({numbers:'later'}),'ready');});
test('only finished numbers, or the ones being updated, may be shown as a total',()=>assert.deepEqual(['coming','updating','none','ready'].map(numbers=>hasNumbers({numbers})),[false,true,false,true]));
test('a group has a total only when each of its meals has numbers',()=>{
 const word=(...words)=>groupNumbers(words.map(numbers=>({numbers})));
 assert.deepEqual([word('ready','coming'),word('none','coming'),word('ready','none'),word('ready','updating'),word('ready','ready')],['coming','coming','none','updating','ready']);
 const parts=groupedParts([card('ready',{items:[item]}),card('coming',{photos:[],pending_photos:[{width:8,height:6}]})]);
 assert.deepEqual([parts.numbers,parts.photos.length,parts.pending_photos.length],['coming',1,1]);
 assert.deepEqual(socialCardPost({...card('ready'),...parts}).items,[],'a part of the total is never shown as the whole');
});
test('a card without numbers has its photo and words, no nutrition slide and no foods',()=>{
 for(const word of ['coming','none']){const post=socialCardPost(card(word));assert.deepEqual([post.sharedNumbers,post.slides.map(slide=>slide.kind),post.items,post.caption],[word,['photo'],[],'Lunch']);}
 const post=socialCardPost(card('updating',{items:[item]}));assert.deepEqual([post.slides.map(slide=>slide.kind),post.items.length],[['photo','card'],1]);
});
test('a page opened before this change is sent only meals it can show; a new page asks for all',()=>{
 const all=['coming','updating','none','ready'].map(word=>card(word)),ids=list=>list.map(({id})=>id);
 assert.deepEqual(ids(forPage(all,takesUnfinished(new URLSearchParams('before=x')))),['updating','ready']);
 assert.deepEqual(ids(forPage(all,takesUnfinished(new URLSearchParams('unfinished=1')))),['coming','updating','none','ready']);
});
