'use client';

import type { AppRouterInstance } from "next/dist/shared/lib/app-router-context.shared-runtime";
import {flushSync} from 'react-dom';

let frame:number|null=null;
let task:ReturnType<typeof setTimeout>|null=null;
export function cancelPostOpenNavigation():void {
  if(frame!==null)cancelAnimationFrame(frame);
  if(task!==null)clearTimeout(task);
  frame=null;task=null;
}

/** A phone that is offline cannot open a meal: the service worker would answer the request with the cached shell and the document would reload. */
export function cannotOpenPost(): boolean {
  return navigator.onLine === false && !matchMedia("(min-width:1024px)").matches;
}

/** Commit the provisional phone frame and let it paint before navigation work. */
export function openPost(id: string, href: string, router: AppRouterInstance): void {
  cancelPostOpenNavigation();
  if (matchMedia("(min-width:1024px)").matches && document.querySelector("[data-desktop-workspace]")) {
    // Reply links keep their canonical URL so CommentComposer receives reply=1.
    if(new URL(href,window.location.href).searchParams.get("reply")==="1"){router.push(href);return;}
    window.dispatchEvent(new CustomEvent("open-post", { detail: { id } }));
    return;
  }
  if(matchMedia("(min-width:1024px)").matches){router.push(href);return;}
  flushSync(()=>window.dispatchEvent(new CustomEvent("post-open-preview", { detail: { id, committed: true } })));
  if (cannotOpenPost()) return;
  frame=requestAnimationFrame(()=>{
    // Leave a complete frame opportunity before route rendering can occupy the main thread.
    frame=requestAnimationFrame(()=>{
      frame=null;
      task=setTimeout(()=>{task=null;router.push(href);},0);
    });
  });
}

/** Own ordinary phone post links before Next Link starts its navigation. */
export function handlePostOpenClick(event:MouseEvent,router:AppRouterInstance):boolean {
  if(matchMedia("(min-width:1024px)").matches||event.defaultPrevented||event.button!==0||event.metaKey||event.ctrlKey||event.shiftKey||event.altKey)return false;
  const anchor=(event.target as Element|null)?.closest<HTMLAnchorElement>('a[href]');
  if(!anchor||anchor.target||anchor.hasAttribute('download'))return false;
  const url=new URL(anchor.href,window.location.href);
  if(url.origin!==window.location.origin)return false;
  const id=url.pathname.match(/^\/posts\/([0-9a-f-]{36})$/i)?.[1];
  if(!id)return false;
  event.preventDefault();
  openPost(id,url.pathname+url.search+url.hash,router);
  return true;
}
