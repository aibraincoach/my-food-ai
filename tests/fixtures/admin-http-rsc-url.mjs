import {prepareFlightRouterStateForRequest} from 'next/dist/client/flight-data-helpers.js';
import {computeCacheBustingSearchParam} from 'next/dist/shared/lib/router/utils/cache-busting-search-param.js';
// Installed Next segment-cache/cache.js1139–1144 route-tree prefetch contract.
export const ADMIN_STATIC_PREFETCH_HEADERS=Object.freeze({RSC:'1','Next-Router-Prefetch':'1','Next-Router-Segment-Prefetch':'/_tree'});
// Match installed Next base-server's RSC cache-key inputs; never follow a redirect.
export async function adminHttpRequestUrl(base,path,sentHeaders){
 const url=new URL(path,base),headers=new Headers(sentHeaders);
 if(headers.get('RSC')==='1'){
  const value=name=>headers.get(name)??undefined;
  const prefetch=value('Next-Router-Prefetch');
  const validPrefetch=['1','2','3'].includes(prefetch)?prefetch:undefined;
  url.searchParams.set('_rsc',await computeCacheBustingSearchParam(validPrefetch,value('Next-Router-Segment-Prefetch'),value('Next-Router-State-Tree'),value('Next-Url')));
 }
 return url.href;
}

// Explicit synthetic current /admin/people page, not an observed browser state.
// Installed fetch-server-response.js83–87 uses this serializer, without prefetch1.
export function adminPersonNavigationHeaders(){
 const currentTree=['',{children:['admin',{children:['people',{children:['__PAGE__',{}]}]}]}];
 return {RSC:'1','Next-Router-State-Tree':prepareFlightRouterStateForRequest(currentTree)};
}
