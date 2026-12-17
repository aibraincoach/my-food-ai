import assert from 'node:assert/strict';
import test from 'node:test';
import {createPhotoSwipe,stepPhotoSlide} from '../src/lib/media/photo-swipe.ts';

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

// Mirrors the viewer retaining slide=2 when its third photo is removed.
test('the first backward gesture after removing the last photo steps from the displayed index',()=>{
 let rawIndex=2,count=3;
 const swipe=createPhotoSwipe({snapshot:()=>({index:Math.min(rawIndex,count-1),count,width:390}),offset(){},step:value=>{rawIndex=stepPhotoSlide(rawIndex,count,value);}});
 count=2;
 swipe.down({id:1,x:100,y:100});swipe.move({id:1,x:280,y:100});swipe.up({id:1,x:280,y:100});
 assert.equal(rawIndex,0);
 assert.equal(stepPhotoSlide(2,2,-1),0,'keyboard Left uses the same normalized movement');
 assert.equal(stepPhotoSlide(2,2,1),1,'keyboard Right stays at the new last photo');
});
