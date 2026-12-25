import test from 'node:test';
import assert from 'node:assert/strict';
import {followOffer,approvedOutcome,withdrawnAsker} from '../src/lib/social/follow-news.ts';
test('what a request card offers: nothing when I follow them, otherwise at once or a request, never a promise from missing facts',()=>{
 for(const [other_way,follow_back,want] of [['already','at_once','none'],['back','at_once','none'],[null,'at_once','at_once'],['pending','at_once','at_once'],[null,'request','request'],[null,null,'request']])assert.equal(followOffer({other_way,follow_back}),want);
});
test('the card tells what was written, not what the button had promised',()=>{
 for(const [answer,offer,now,then] of [['approved_and_following','at_once','mutual','none'],['approved_and_following','none','known','none'],['approved_and_requested','request','requested','none'],['approved','at_once','only','at_once'],['approved','request','only','request'],
  ['approved_but_changed','at_once','only','request'],['approved_but_changed','request','only','at_once'],['gone','at_once','gone','none'],['not_waiting','at_once','not_waiting','none']])assert.deepEqual(approvedOutcome(answer,offer),{now,offer:then});
});
test('a request counts as withdrawn only when nothing from that person waits or was approved, and the list could be read',()=>{
 const row=(direction,handle)=>({direction,handle});
 for(const [handle,rows,want] of [['mika',[],'mika'],['mika',[row('outgoing','mika'),row('incoming','leo')],'mika'],['mika',[row('incoming','mika')],null],['mika',null,null],[null,[],null]])assert.equal(withdrawnAsker(handle,rows),want);
});
