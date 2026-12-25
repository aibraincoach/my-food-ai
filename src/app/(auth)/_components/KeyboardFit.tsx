'use client';
import {useEffect,useRef} from 'react';

/** A phone's keyboard covers the bottom of the page without making it shorter. While it is open, the brand and the
 * form fill the part that can be seen, so the field and its button sit just above the keyboard. */
export function KeyboardFit(){
 const mark=useRef<HTMLSpanElement>(null);
 useEffect(()=>{
  const view=window.visualViewport,shell=mark.current?.closest<HTMLElement>('.mfaAuth-shell');
  if(!view||!shell)return;
  const fit=()=>{
   const typing=shell.contains(document.activeElement)&&document.activeElement instanceof HTMLInputElement;
   // Pinch zoom makes the visible part smaller too, and must be left alone.
   if(!typing||Math.abs(view.scale-1)>.01||window.innerHeight-view.height<120){delete shell.dataset.keyboard;return;}
   shell.dataset.keyboard='';shell.style.setProperty('--auth-visible',view.height+'px');
   // When the form is taller than what is left, its button counts most.
   const screen=shell.querySelector<HTMLElement>('.mfaAuth-screen');
   if(screen)window.scrollTo(0,Math.max(0,screen.getBoundingClientRect().bottom+window.scrollY-view.height));
  };
  view.addEventListener('resize',fit);
  return()=>{view.removeEventListener('resize',fit);delete shell.dataset.keyboard;};
 },[]);
 return <span ref={mark} hidden/>;
}
