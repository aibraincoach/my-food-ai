'use client';
import PostCard from '@/components/PostCard';
import {socialCardPost} from '@/lib/social/card';
import {hasNumbers} from '@/lib/social/shared-numbers';
import type {SharedCard} from '@/lib/social/read';
import MealReactions from './MealReactions';
import MealReplies from './MealReplies';
import SharedFoods from './SharedFoods';
import {useSharedCard} from './use-shared-card';
/** Round 112, the meal page: photo, poster, like and reply, caption, numbers, replies, and the foods last. */
export default function SharedMealBody({card:initial,joined}:{card:SharedCard;joined:boolean}){
 const {card,element}=useSharedCard(initial,joined);
 return <><div ref={element}><PostCard post={socialCardPost(card)} showDate page={
   <div className="px-screen-x"><MealReactions postId={card.id} owner={card.follow_state==='self'} signedIn={joined} likes={card.like_count} comments={card.comment_count} liked={card.liked_by_me}/></div>}/></div>
  <MealReplies postId={card.id} signedIn={joined}/>
  {hasNumbers(card)&&card.items.length>0&&<div className="px-screen-x pb-4"><SharedFoods items={card.items}/></div>}</>;
}
