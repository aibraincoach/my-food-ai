import assert from 'node:assert/strict';
import test from 'node:test';
import {createPhotoSwipe} from '../src/lib/media/photo-swipe.ts';

function viewer(){
 let index=0,offset=0;const steps=[];
 const swipe=createPhotoSwipe({snapshot:()=>({index,count:3,width:390}),offset:value=>{offset=value;},step:value=>{steps.push(value);index+=value;}});
 const point=(x,y=120,id=1)=>({id,x,y});
 const drag=(from,to)=>{swipe.down(point(from));swipe.move(point(to));swipe.up(point(to));};
 return{swipe,point,drag,steps,get index(){return index;},get offset(){return offset;}};
}

test('three photos follow the finger forward/back and ignore both ends',()=>{
 const v=viewer();v.swipe.down(v.point(100));v.swipe.move(v.point(280));assert.equal(v.offset,0);v.swipe.up(v.point(280));assert.equal(v.index,0);
 v.swipe.down(v.point(280));assert.equal(v.swipe.move(v.point(180)),true);assert.equal(v.offset,-100);v.swipe.up(v.point(100));assert.equal(v.index,1);assert.equal(v.offset,0);
 v.drag(280,100);assert.equal(v.index,2);v.swipe.down(v.point(280));v.swipe.move(v.point(100));assert.equal(v.offset,0);v.swipe.up(v.point(100));assert.equal(v.index,2);
 v.drag(100,280);assert.equal(v.index,1);v.drag(100,280);assert.equal(v.index,0);assert.deepEqual(v.steps,[1,1,-1,-1]);
});

test('a short horizontal drag returns to the current photo',()=>{
 const v=viewer();v.swipe.down(v.point(200));v.swipe.move(v.point(180));assert.equal(v.offset,-20);v.swipe.up(v.point(180));assert.equal(v.offset,0);assert.equal(v.index,0);
});

test('vertical and diagonal gestures never move a photo',()=>{
 for(const [x,y] of [[190,260],[260,280]]){const v=viewer();v.swipe.down(v.point(200));assert.equal(v.swipe.move(v.point(x,y)),false);v.swipe.up(v.point(x,y));assert.equal(v.index,0);assert.equal(v.offset,0);}
});

test('a second finger cancels the swipe until both pointers are released',()=>{
 const v=viewer();v.swipe.down(v.point(280));v.swipe.move(v.point(180));assert.equal(v.offset,-100);
 v.swipe.down(v.point(160,120,2));assert.equal(v.offset,0);v.swipe.up(v.point(100));v.swipe.move(v.point(20,120,2));v.swipe.up(v.point(20,120,2));assert.equal(v.index,0);
 v.drag(280,100);assert.equal(v.index,1);
});

test('native pointer cancellation returns the photo without navigating',()=>{
 const v=viewer();v.swipe.down(v.point(280));v.swipe.move(v.point(180));v.swipe.cancel(1);v.swipe.up(v.point(100));assert.equal(v.offset,0);assert.equal(v.index,0);
});

test('meal detail includes one final results slide with or without a stored card', async () => {
 const {mealDetailSlides}=await import('../src/lib/media/photo-swipe.ts');
 const photos=['one','two','three'].map(url=>({kind:'photo',url}));
 const card={kind:'card',url:'result'};
 assert.deepEqual(mealDetailSlides([...photos,card,card],true),[...photos,card]);
 assert.deepEqual(mealDetailSlides(photos,true).map(slide=>slide.kind),['photo','photo','photo','card']);
 assert.deepEqual(mealDetailSlides([...photos,card],false),photos);
 assert.deepEqual(mealDetailSlides([card],true),[]);
});

test('leaving swipe mode clears a held pointer and its offset even when drawing handles its release',()=>{
 const v=viewer();
 v.swipe.down(v.point(280,120,1));
 v.swipe.move(v.point(180,120,1));
 assert.equal(v.offset,-100);
 v.swipe.reset();
 assert.equal(v.offset,0);
 v.swipe.down(v.point(280,120,2));
 v.swipe.move(v.point(180,120,2));
 v.swipe.up(v.point(100,120,2));
 assert.deepEqual(v.steps,[1]);
});

test('a release from an untracked pointer cannot commit the active swipe',()=>{
 const v=viewer();
 v.swipe.down(v.point(280,120,1));
 v.swipe.move(v.point(140,120,1));
 v.swipe.up(v.point(150,120,2));
 assert.equal(v.index,0);
 assert.equal(v.offset,-140);
 v.swipe.up(v.point(100,120,1));
 assert.deepEqual(v.steps,[1]);
});

test('a touch on a control never starts a swipe and cancels a drag already in progress',()=>{
 const v=viewer();
 v.swipe.down(v.point(280),false);
 assert.equal(v.swipe.move(v.point(140)),false);
 v.swipe.up(v.point(100));
 assert.deepEqual(v.steps,[]);
 v.swipe.down(v.point(280));
 v.swipe.move(v.point(140));
 assert.equal(v.offset,-140);
 v.swipe.down(v.point(370,120,2),false);
 assert.equal(v.offset,0);
 v.swipe.up(v.point(100));
 v.swipe.up(v.point(350,120,2));
 assert.deepEqual(v.steps,[]);
 v.drag(280,100);
 assert.deepEqual(v.steps,[1]);
});
