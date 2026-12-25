import {toFeedItems,type FeedCardPost} from '@/lib/posts/feed';
import type {SharedCard} from './read';
import {hasNumbers,numbersOf} from './shared-numbers';
/** Reuse the owner's item/nutrition mapping and card component, with no owner metadata. */
export function socialCardPost(card:SharedCard):FeedCardPost{
 // Items without their numbers would add up to 0: until there are numbers, there are no items.
 const items=hasNumbers(card)?toFeedItems(card.items):[],numbers=numbersOf(card);
 return{
  id:card.id,visibility:card.visibility,handle:card.handle,eaten_at:card.eaten_at,caption:card.caption,status:'ready',
  sharedNumbers:numbers,pendingPhotos:card.pending_photos??[],
  like_count:card.like_count,comment_count:card.comment_count,liked_by_me:card.liked_by_me,follow_state:card.follow_state,
  sharedAvatarUrl:card.avatar_url,example:card.example===true,drink:null,
  photoUrl:card.photos[0]?.url??null,
  slides:[...card.photos.map(photo=>({url:photo.url,kind:'photo' as const,not_eaten:photo.not_eaten,
   width:photo.width??undefined,height:photo.height??undefined})),
   ...(card.photos.length&&hasNumbers(card)?[{url:'',kind:'card' as const}]:[])],
  items,count_text:items[0]?.count_text??null,
 };
}
