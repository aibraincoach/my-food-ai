import assert from 'node:assert/strict';
import test from 'node:test';
import {createRequire} from 'node:module';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import en from '../messages/en.json' with {type:'json'};
import ja from '../messages/ja.json' with {type:'json'};
import {displayItemName} from '../src/lib/nutrition/app-name.ts';
import {nutritionTranslator} from '../src/i18n/nutrition.ts';
import {readSocialCards} from '../src/lib/social/read.ts';
import {socialCardPost} from '../src/lib/social/card.ts';
import {toFeedItems} from '../src/lib/posts/feed.ts';
const require=createRequire(import.meta.url),PostCard=require('../src/components/PostCard.tsx').default,NextIntlClientProvider=require('next-intl').NextIntlClientProvider,SocialSettings=require('../src/components/social/SocialSettings.tsx').default,MealVisibilityControl=require('../src/components/social/MealVisibilityControl.tsx').default,ProfileAvatarControl=require('../src/components/ProfileAvatarControl.tsx').default;
const {AppRouterContext}=require('next/dist/shared/lib/app-router-context.shared-runtime.js');
const id='14660000-0000-4000-8000-000000000010',photo='/p/14660000-0000-4000-8000-000000000011_'+'a'.repeat(32)+'_1080.webp';
const item={id:'14660000-0000-4000-8000-000000000012',name:'Rice',portion_text:'100 g',portion_grams:100,count_text:null,not_eaten_grams:null,not_eaten_calories:null,not_eaten_count_text:null,calories:130,protein_g:2,carbs_g:28,fat_g:0.3,fibre_g:0.5,sugar_g:0,sodium_mg:0,micronutrients:[]};
const card={id,handle:'son_fixture',avatar_url:'/a/14660000-0000-4000-8000-000000000013_'+'b'.repeat(32)+'.webp',eaten_at:'2026-11-22T08:00:00Z',caption:'Lunch',visibility:'followers',photos:[{url:photo,width:800,height:800,not_eaten:true}],items:[item]};
const router={push(){},replace(){},prefetch(){},refresh(){},back(){},forward(){}};
const renderComponent=(component,props)=>renderToStaticMarkup(React.createElement(AppRouterContext.Provider,{value:router},React.createElement(NextIntlClientProvider,{locale:'en',timeZone:'UTC',messages:en},React.createElement(component,props))));
const render=post=>renderComponent(PostCard,{post});
test('social adapter reuses owner nutrition mapping without inventing owner metadata or a discovery timestamp',()=>{
 const post=socialCardPost(card);assert.deepEqual(post.items,toFeedItems(card.items));assert.equal(post.drink,null);assert.equal(post.sharedAvatarUrl,card.avatar_url);assert.equal(post.photoUrl,photo);
 for(const key of ['created_at','user_id','fail_reason','modelCommentId','analysisFingerprint','agent_token_id','pendingItems'])assert.ok(!Object.hasOwn(post,key),key+' leaked into shared card');
 assert.equal(post.status,'ready');assert.ok(post.slides.filter(slide=>slide.kind==='photo').every(slide=>slide.url.startsWith('/p/')));
});
test('the common card renders a shared author and opaque avatar with a photo reaction target and without owner controls',()=>{
 const html=render(socialCardPost(card));assert.ok(html.includes('son_fixture'));assert.ok(html.includes('Rice'),'Shared card shows item names alongside photos');assert.ok(html.includes(card.avatar_url));assert.ok(html.includes('/social/'+id));
 assert.ok(!html.includes('/api/media/avatar/'));assert.ok(!html.includes('/api/media/feed/'));assert.ok(!html.includes('data-removal-menu'));assert.ok(html.includes('data-tap-control'));
 assert.ok(!html.includes('aria-pressed='),'No feedback/save actions');
});
test('the common card keeps existing owner controls when no shared context is supplied',()=>{
 const own={...socialCardPost(card),created_at:'2026-11-22T08:01:00Z',user_id:'14660000-0000-4000-8000-000000000001'};delete own.sharedAvatarUrl;
 const html=render(own);assert.ok(html.includes(en.postMenu.mealMenu));assert.ok(html.includes(en.postMenu.editCaption));assert.ok(html.includes('aria-pressed='));assert.ok(html.includes('/posts/'+id));
});

test('a ready card keeps the reaction tap target on both the retained upload and the next photo',()=>{
 const secondPhoto=photo.replace('a'.repeat(32),'c'.repeat(32));
 const post={...socialCardPost({...card,photos:[card.photos[0],{...card.photos[0],url:secondPhoto}]}),user_id:'owner'};
 const upload={postId:id,previewUrl:'/fixture-retained.jpg',caption:'Retained',operationId:'fixture',state:'processing'};
 const html=renderComponent(PostCard,{post,upload});
 const photoLinks=[...html.matchAll(/<a[^>]*href="[^"]+"[^>]*>.*?<\/a>/g)].map(match=>match[0]);
 assert.ok(photoLinks.some(link=>link.includes('/posts/'+id)&&link.includes('src="/fixture-retained.jpg"')));
 assert.ok(photoLinks.some(link=>link.includes('/posts/'+id)&&link.includes('src="'+secondPhoto+'"')));
 const pending=renderComponent(PostCard,{post:{...post,status:'queued'},upload:{...upload,postId:undefined,state:'uploading'}});
 assert.match(pending,/<div inert=""[^>]*>.*?<img[^>]*src="\/fixture-retained.jpg"/);
});

test('server-rendered sharing settings wait for working client handlers before accepting input',()=>{
 const html=renderComponent(SocialSettings,{defaultVisibility:'only_me',mealCount:3});
 const buttons=[...html.matchAll(/<button[^>]*>/g)].map(m=>m[0]);assert.equal(buttons.length,2);assert.ok(buttons.every(tag=>tag.includes('disabled=""')),'Audience buttons wait for handlers');
});
test('server-rendered meal visibility waits for a working client change handler',()=>{
 const html=renderComponent(MealVisibilityControl,{postId:id,visibility:'followers'});
 assert.match(html,/<button[^>]*disabled=""/,'Per-meal audience waits for client-ready');
});

test('profile photo buttons wait for client handlers before accepting a click',()=>{
 const html=renderComponent(ProfileAvatarControl,{userId:'14660000-0000-4000-8000-000000000001',handle:'son_fixture',initialMediaId:null});
 const buttons=[...html.matchAll(/<button[^>]*>/g)].map(match=>match[0]);assert.ok(buttons.length>0);assert.ok(buttons.every(tag=>tag.includes('disabled=""')),'Photo buttons are disabled until client-ready');
});

test('a Japanese follower card localizes app provenance and preserves an identical typed name',()=>{
 const name='Mystery cocktail (unknown cocktail)';
 const shared=socialCardPost({...card,items:[{...item,id:'app',name,source_ref:'unavailable:unknown_cocktail:Mystery cocktail'}, {...item,id:'typed',name,source_ref:null,resolution:null}]});
 const tn=nutritionTranslator('ja');
 assert.equal(displayItemName(shared.items[0],tn),'Mystery cocktail（不明なカクテル）');
 assert.equal(displayItemName(shared.items[1],tn),name);
 const html=renderToStaticMarkup(React.createElement(AppRouterContext.Provider,{value:router},React.createElement(NextIntlClientProvider,{locale:'ja',timeZone:'UTC',messages:ja},React.createElement(PostCard,{post:shared}))));
 assert.ok(html.includes('Mystery cocktail（不明なカクテル）'));assert.ok(html.includes(name));
});

test('shared API projection keeps app descriptors but strips raw nutrition provenance',async()=>{
 const rows=await readSocialCards({rpc:async()=>({data:[{...card,items:[{...item,source_ref:'unavailable:unknown_cocktail:Mystery cocktail',resolution:null},{...item,id:'private',source_ref:'barcode-own:private-fixture-code',resolution:{name:'Rice',private:'omit'}}]}],error:null})});
 assert.deepEqual(rows[0].items[0].appName,{key:'unknownCocktail',name:'Mystery cocktail'});
 for(const row of rows[0].items){assert.ok(!Object.hasOwn(row,'source_ref'));assert.ok(!Object.hasOwn(row,'resolution'));}
 assert.ok(!JSON.stringify(rows).includes('private-fixture-code'));
});

for(const locale of ['en','ja'])test(locale+' followed profile with no shared meals never tells the viewer to follow more people',()=>{
 const SocialFeed=require('../src/components/social/SocialFeed.tsx').default,messages=locale==='en'?en:ja;
 const html=renderToStaticMarkup(React.createElement(AppRouterContext.Provider,{value:router},React.createElement(NextIntlClientProvider,{locale,timeZone:'UTC',messages},React.createElement(SocialFeed,{initial:[],next:null,authorHandle:'son_fixture'}))));
 assert.ok(html.includes(messages.social.nothingShared));assert.ok(!html.includes(messages.social.findPeople));assert.ok(!html.includes(messages.social.followingEmptyTitle));
});

test('camera does not expose the relocated review audience control',()=>{
 const CaptureSheet=require('../src/components/CaptureSheet.tsx').default,html=renderComponent(CaptureSheet,{initialMode:'photo',onClose(){}});
 assert.ok(!html.includes(en.social.mealVisibility),'Camera must not offer the removed audience selector');
 assert.ok(!html.includes(en.social.changeAudience),'Audience changes belong to meal review, not camera controls');
});

test('followed profile renders the drawn three-column grid with shared links and no owner metadata',()=>{
 const SocialFeed=require('../src/components/social/SocialFeed.tsx').default,html=renderComponent(SocialFeed,{initial:[card],next:null,authorHandle:'son_fixture',layout:'grid'});
 assert.ok(html.includes('data-shared-grid'));assert.ok(html.includes('grid-cols-3'));assert.ok(html.includes('/social/'+id));assert.ok(html.includes(photo));assert.ok(!html.includes('data-post-created'));assert.ok(!html.includes('data-desktop-post'));assert.ok(!html.includes('/posts/'+id));
});
