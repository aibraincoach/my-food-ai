"use client";
import {useTranslations} from 'next-intl';

import { useEffect, useState } from "react";
import Link from "@/components/DeferredPrefetchLink";
import { usePathname } from "next/navigation";
import { Icon, type IconName } from "@/components/ui/Icon";
import Avatar from "@/components/Avatar";
import { useProfileIdentity } from "@/components/PostHandle";
import {compactFor,isActiveNav,navigationScrollTop,navigationScrollTracker,resetActiveNavigation} from "@/lib/ui/navigation-scroll";
import { Tooltip } from "@/components/ui/Tooltip";
export function dismissSheets() { window.dispatchEvent(new Event('close-sheets')); }
export default function BottomBar({ onPlus, menuOpen = false }: { onPlus: () => void; menuOpen?: boolean }) {
 const t=useTranslations('navigation');
 const SLOTS: { href: string; label: string; icon: IconName }[] = [
  { href: "/", label: t('home'), icon: "home" }, { href: "/discover", label: t('discover'), icon: "compass" },
  { href: "/days", label: t('days'), icon: "days" }, { href: "/profile", label: t('profile'), icon: "profile" },
];

  const pathname = usePathname();
  const [feedEmpty,setFeedEmpty]=useState(false);
  const [compactPath,setCompactPath]=useState<string|null>(null);
  const compact=compactFor(compactPath,pathname);
  const [tracker]=useState(navigationScrollTracker);
  useEffect(()=>{
    tracker.reset(navigationScrollTop());
    const scroll=()=>{const compact=tracker.scroll(navigationScrollTop());if(compact!==null)setCompactPath(compact?pathname:null);};
    window.addEventListener('scroll',scroll,{passive:true});
    // Leaving a path forgets its compact state, so returning starts expanded like the tracker.
    return()=>{window.removeEventListener('scroll',scroll);setCompactPath(null);};
  },[pathname,tracker]);
  const identity=useProfileIdentity();
  useEffect(()=>{
    const state=(event:Event)=>{const empty=(event as CustomEvent).detail?.empty;if(typeof empty==='boolean')setFeedEmpty(empty);};
    window.addEventListener('feed-state',state);window.dispatchEvent(new Event('feed-state-request'));
    return()=>window.removeEventListener('feed-state',state);
  },[]);
  const link=(slot:typeof SLOTS[number])=>{
    const active=isActiveNav(slot.href,pathname);
    return <Link prefetchOnPress prefetchOnIdle={slot.href==='/discover'} key={slot.href} href={slot.href} onClick={event=>{
      if(event.defaultPrevented||event.button!==0||event.metaKey||event.ctrlKey||event.shiftKey||event.altKey)return;
      dismissSheets();
      if(slot.href===pathname){event.preventDefault();tracker.reset(navigationScrollTop());setCompactPath(null);resetActiveNavigation(slot.href);}
    }} aria-label={slot.label} aria-current={active?'page':undefined} className={`flex h-14 min-w-11 flex-col items-center justify-center gap-1 rounded-[23px] active:opacity-50 ${active?'font-semibold text-text':'text-muted'}`}>
      {slot.href==='/profile'&&identity.avatarMediaId&&identity.handle?<Avatar handle={identity.handle} userId={identity.userId} mediaId={identity.avatarMediaId} sizePx={24} textClassName="text-avatar-sm"/>:<Icon name={slot.icon} active={active} size={24}/>}
      {!compact&&<span aria-hidden="true" className="max-w-full truncate whitespace-nowrap text-[10.5px] leading-none">{slot.label}</span>}
    </Link>;
  };
  return <nav aria-label={t('primary')} aria-hidden={menuOpen||undefined} inert={menuOpen} data-pill data-compact={compact||undefined} className={`fixed left-1/2 z-50 [[data-mfa-sheet-open]_&]:z-[70] grid w-[calc(100%-32px)] max-w-[350px] -translate-x-1/2 grid-cols-5 grid-rows-1 items-center rounded-[33px] bg-surface-94 px-[6px] ${compact?'h-11':'h-[66px]'}`} style={{opacity:menuOpen?0:1,pointerEvents:menuOpen?'none':undefined,bottom:'calc(24px + env(safe-area-inset-bottom))'}}>
    {link(SLOTS[0])}{link(SLOTS[1])}
    <div className="relative flex h-14 items-center justify-center">
      {pathname==='/'&&feedEmpty&&<div className="[body:has([data-toast])_&]:hidden pointer-events-none absolute bottom-full left-1/2 -translate-x-1/2 whitespace-nowrap pb-4"><Tooltip>{t('photoHint')}</Tooltip></div>}
      <button type="button" id="post-menu-toggle" aria-label={menuOpen?t('closeMenu'):t('postMeal')} aria-expanded={menuOpen} aria-controls="post-menu" onClick={()=>{if(!menuOpen)dismissSheets();onPlus();}} className="flex h-14 w-11 items-center justify-center text-text active:opacity-50"><span className="flex size-[34px] items-center justify-center rounded-circle border-[1.5px] border-text"><Icon name="plus" size={20} className={`motion-safe:transition-transform motion-safe:duration-150 ${menuOpen?'rotate-45':''}`} /></span></button>
    </div>
    {link(SLOTS[2])}{link(SLOTS[3])}
  </nav>;
}
