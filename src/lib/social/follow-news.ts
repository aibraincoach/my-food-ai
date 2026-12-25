import type {ApproveAnswer,FollowBack} from './visibility';

/** One row of follow_news(): someone who waits for me, someone I approved, or someone who approved me. */
export type FollowNews={kind:'asked'|'approved'|'answered';handle:string;avatar_url:string|null;display_name:string|null;meals:number|null;joined:string|null;happened_at:string;other_way:'back'|'already'|'pending'|null;follow_back:FollowBack|null};
/** What approving can do about following them: nothing to offer, at once, or only a request. */
export type FollowOffer='none'|FollowBack;
export const followOffer=(row:Pick<FollowNews,'other_way'|'follow_back'>):FollowOffer=>row.other_way==='already'||row.other_way==='back'?'none':row.follow_back??'request';
/** The person a phone notification was about, when they no longer ask: nothing from them waits or was approved. Unread connections prove nothing. */
export const withdrawnAsker=(handle:string|null,connections:{direction:string;handle:string}[]|null):string|null=>handle&&connections&&!connections.some(row=>row.direction==='incoming'&&row.handle===handle)?handle:null;
/** The card after an answer. `offer` is what following back means from here on. */
export type FollowOutcome={now:'mutual'|'known'|'only'|'requested'|'gone'|'not_waiting'|'declined';offer:FollowOffer};
/** The card tells what was written, never what the button had promised. */
export function approvedOutcome(answer:ApproveAnswer,offer:FollowOffer):FollowOutcome{
 if(answer==='gone'||answer==='not_waiting')return {now:answer,offer:'none'};
 if(answer==='approved_and_following')return {now:offer==='none'?'known':'mutual',offer:'none'};
 if(answer==='approved_and_requested')return {now:'requested',offer:'none'};
 // Following back had become the other kind between the page and the tap: only the approval was written.
 if(answer==='approved_but_changed')return {now:'only',offer:offer==='at_once'?'request':'at_once'};
 return {now:'only',offer};
}
