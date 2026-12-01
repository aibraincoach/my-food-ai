'use client';
import NextLink from 'next/link';
import {useCallback,useEffect, type ComponentProps} from 'react';
import {useRouter} from 'next/navigation';

let interactionIdle:Promise<void>|undefined;
// Let the first interaction commit and receive a frame before speculative routes
// compete for the main thread. This promise is shared by the visible links.
function afterInteraction():Promise<void> {
  return interactionIdle??=new Promise(resolve=>{
    const interacted=()=>{
      window.removeEventListener('pointerup',interacted);
      window.removeEventListener('keydown',interacted);
      requestAnimationFrame(()=>requestAnimationFrame(()=>{
        if(window.requestIdleCallback)window.requestIdleCallback(()=>resolve());
        else setTimeout(resolve,0);
      }));
    };
    window.addEventListener('pointerup',interacted,{passive:true});
    window.addEventListener('keydown',interacted);
  });
}

type Props=Omit<ComponentProps<typeof NextLink>,'href'> & {href:string};
/** Keep normal navigation, but replace automatic viewport/refresh prefetches. */
export default function DeferredPrefetchLink({href,prefetch,onPointerEnter,onFocus,...props}:Props) {
  const router=useRouter();
  const prefetchRoute=useCallback(()=>{
    if(prefetch!==false&&href.startsWith('/')&&!href.startsWith('//')&&new URL(href,window.location.href).pathname!==window.location.pathname)router.prefetch(href);
  },[href,prefetch,router]);
  useEffect(()=>{
    let mounted=true;
    void afterInteraction().then(()=>{if(mounted)prefetchRoute();});
    return()=>{mounted=false;};
  // A route refresh preserves these client links; it must not restart prefetch.
  },[prefetchRoute]);
  const intent=()=>{void afterInteraction().then(()=>{prefetchRoute();});};
  return <NextLink {...props} href={href} prefetch={false}
    onPointerEnter={event=>{onPointerEnter?.(event);if(!event.defaultPrevented)intent();}}
    onFocus={event=>{onFocus?.(event);if(!event.defaultPrevented)intent();}}/>;
}
