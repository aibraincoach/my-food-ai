import test from 'node:test';
import assert from 'node:assert/strict';
import {createClient} from '@supabase/supabase-js';
import {editPostItem} from '../src/lib/posts/items.ts';
import {parseCommentMessage} from '../src/lib/posts/comment-message.ts';
function fixture(grams,{throwNote=false,rpcError=false}={}){
 const events=[],notes=[];let committed=false;
 const db=createClient('http://127.0.0.1:1','fixture',{auth:{persistSession:false},global:{fetch:async(input,init)=>{
  const url=new URL(input instanceof Request?input.url:String(input));
  if(url.pathname.endsWith('/current_post_items')){const row={name:'Broth',portion_grams:grams};return Response.json((new Headers(init?.headers).get('Accept')??'').includes('vnd.pgrst.object')?row:[row]);}
  if(url.pathname.endsWith('/rpc/edit_post_item')){if(rpcError)return Response.json({code:'PT409',message:'changed'},{status:409});committed=true;events.push('commit');return Response.json('renamed-item');}
  if(url.pathname.endsWith('/post_comments')){notes.push(JSON.parse(init.body));events.push('note');return new Response(null,{status:201});}
  throw Error('Unexpected request '+url.pathname);
 }}});
 if(throwNote){const from=db.from.bind(db);db.from=table=>table==='post_comments'?{insert:async value=>{notes.push(value);events.push('note');throw Error('note storage unavailable');}}:from(table);}
 return{db,events,notes,get committed(){return committed;}};
}
const edit={action:'rename',item_id:'old-item',name:'Soup'};
test('renaming a zero-gram item keeps the committed edit when strict note validation rejects zero',async t=>{
 t.mock.method(console,'error',()=>{});const f=fixture(0);
 assert.throws(()=>parseCommentMessage({code:'editRenamed',values:{name:'Soup',before:'Broth',grams:0,amount:null,unit:'g'}}),'the note schema remains strict');
 const result=await editPostItem(f.db,'post','owner',edit);
 assert.equal(f.committed,true);assert.deepEqual(result,{error:null,itemId:'renamed-item'});assert.deepEqual(f.events,['commit']);assert.equal(f.notes.length,0,'invalid note is never inserted');
});
test('a thrown note write cannot turn a committed valid rename into a failed edit',async t=>{
 t.mock.method(console,'error',()=>{});const f=fixture(50,{throwNote:true});
 const result=await editPostItem(f.db,'post','owner',edit);
 assert.equal(f.committed,true);assert.deepEqual(result,{error:null,itemId:'renamed-item'});assert.deepEqual(f.events,['commit','note']);assert.equal(parseCommentMessage(f.notes[0].message).values.grams,50);
});
test('an edit RPC refusal stays a refusal and never attempts a note',async()=>{
 const f=fixture(0,{rpcError:true});const result=await editPostItem(f.db,'post','owner',edit);
 assert.equal(result.error.code,'PT409');assert.equal(f.committed,false);assert.equal(f.notes.length,0);
});
