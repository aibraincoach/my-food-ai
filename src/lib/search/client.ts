import {SEARCH_CLIENT_TIMEOUT_MS} from './deadline';
import {abortSignals} from '@/lib/cancellation';
import type {FeedPost} from '@/lib/posts/feed';

/** The server refused the search and said why. */
export class MealSearchRefused extends Error{constructor(readonly body:unknown){super('Search refused');}}

/** One browser budget includes the response body, not just its headers. */
export async function readMealSearch(query:string,signal:AbortSignal,locale:string):Promise<{posts:FeedPost[];truncated:boolean}>{
 const scope=abortSignals.scope([signal],SEARCH_CLIENT_TIMEOUT_MS);
 try{
  const zone=Intl.DateTimeFormat(locale).resolvedOptions().timeZone;
  const response=await fetch(`/api/search?q=${encodeURIComponent(query)}&tz=${encodeURIComponent(zone)}`,{cache:'no-store',signal:scope.signal});
  if(response.status===429||response.status===403)throw new MealSearchRefused(await response.json().catch(()=>null));
  if(!response.ok)throw Error('Search unavailable');
  const data=await response.json();
  if(!Array.isArray(data?.posts))throw Error('Invalid search response');
  return {posts:data.posts,truncated:Boolean(data.truncated)};
 }finally{scope.dispose();}
}
