import {abortSignals} from '@/lib/cancellation';
import type {FeedPost} from '@/lib/posts/feed';

/** One browser budget includes the response body, not just its headers. */
export async function readMealSearch(query:string,signal:AbortSignal):Promise<{posts:FeedPost[];truncated:boolean}>{
 const scope=abortSignals.scope([signal],8000);
 try{
  const zone=Intl.DateTimeFormat().resolvedOptions().timeZone;
  const response=await fetch(`/api/search?q=${encodeURIComponent(query)}&tz=${encodeURIComponent(zone)}`,{cache:'no-store',signal:scope.signal});
  if(!response.ok)throw Error('Search unavailable');
  const data=await response.json();
  if(!Array.isArray(data?.posts))throw Error('Invalid search response');
  return {posts:data.posts,truncated:Boolean(data.truncated)};
 }finally{scope.dispose();}
}
