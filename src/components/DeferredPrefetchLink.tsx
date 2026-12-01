'use client';
import NextLink from 'next/link';
import {useCallback,useEffect,useRef, type ComponentProps} from 'react';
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

let searchWarmPending=false,searchWarmDone=false;
function warmSearchAfterPaint(warm:()=>boolean) {
  try{if(window.sessionStorage?.getItem('mfa:search-idle-prefetched')==='1')searchWarmDone=true;}catch{}
  if(searchWarmDone||searchWarmPending)return;
  searchWarmPending=true;
  requestAnimationFrame(()=>requestAnimationFrame(()=>{
    const idle=()=>{
      searchWarmPending=false;
      if(!warm())return;
      searchWarmDone=true;
      try{window.sessionStorage?.setItem('mfa:search-idle-prefetched','1');}catch{}
    };
    if(window.requestIdleCallback)window.requestIdleCallback(idle);
    else setTimeout(idle,0);
  }));
}

type Props=Omit<ComponentProps<typeof NextLink>,'href'|'ref'> & {href:string;prefetchOnPress?:boolean;prefetchOnIdle?:boolean};
/** Keep normal navigation, but replace automatic viewport/refresh prefetches. */
export default function DeferredPrefetchLink({href,prefetch,prefetchOnPress=false,prefetchOnIdle=false,onPointerDown,onTouchStart,onPointerEnter,onFocus,...props}:Props) {
  const router=useRouter(),anchor=useRef<HTMLAnchorElement>(null);
  const prefetchRoute=useCallback(()=>{
    if(prefetch!==false&&href.startsWith('/')&&!href.startsWith('//')&&new URL(href,window.location.href).pathname!==window.location.pathname){router.prefetch(href);return true;}return false;
  },[href,prefetch,router]);
  useEffect(()=>{
    const element=anchor.current;
    if(!element||prefetch===false||typeof IntersectionObserver==='undefined')return;
    let mounted=true,visible=false;
    const observer=new IntersectionObserver(entries=>{
      visible=entries.some(entry=>entry.isIntersecting);
      if(!visible)return;
      if(prefetchOnIdle&&href==='/search')warmSearchAfterPaint(()=>{
        const box=element.getBoundingClientRect();
        return mounted&&visible&&box.width>0&&box.height>0&&box.bottom>0&&box.top<innerHeight&&box.right>0&&box.left<innerWidth&&prefetchRoute();
      });
      void afterInteraction().then(()=>{
        if(!mounted||!visible)return;
        const box=element.getBoundingClientRect();
        if(!box.width||!box.height||box.bottom<=0||box.top>=innerHeight||box.right<=0||box.left>=innerWidth)return;
        prefetchRoute();observer.disconnect();
      });
    });
    observer.observe(element);
    return()=>{mounted=false;observer.disconnect();};
  // Refresh keeps these client links and does not re-observe or prefetch them.
  },[href,prefetch,prefetchOnIdle,prefetchRoute]);
  const intent=()=>{void afterInteraction().then(()=>{prefetchRoute();});};
  return <NextLink {...props} ref={anchor} href={href} prefetch={false}
    onPointerDown={event=>{onPointerDown?.(event);if(prefetchOnPress&&!event.defaultPrevented)prefetchRoute();}}
    onTouchStart={event=>{onTouchStart?.(event);if(prefetchOnPress&&!event.defaultPrevented&&!('PointerEvent' in window))prefetchRoute();}}
    onPointerEnter={event=>{onPointerEnter?.(event);if(!event.defaultPrevented)intent();}}
    onFocus={event=>{onFocus?.(event);if(!event.defaultPrevented)intent();}}/>;
}
