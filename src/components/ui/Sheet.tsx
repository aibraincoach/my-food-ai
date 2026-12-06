'use client';
import {useTranslations} from 'next-intl';
import {useEffect,useRef,useState,useSyncExternalStore,type ReactNode,type CSSProperties} from 'react';
import {createPortal} from 'react-dom';
import {lockBodyScroll} from '@/lib/ui/scroll-lock';
import {MODAL_LAYER,inertOutside} from '@/lib/ui/modal';
import {Icon} from '@/components/ui/Icon';
type Props={open:boolean;onClose:()=>void;children:ReactNode;label:string;closeLabel?:string;hideClose?:boolean;confirmation?:boolean;modal?:boolean;panelStyle?:CSSProperties;initialFocus?:string};
const mountedSheets:HTMLDivElement[]=[];
const subscribeMounted=()=>()=>{};
/** Default sheets share focus with the pill; modal edits cover it and retain focus inside. */
export function Sheet({open,onClose,children,label,closeLabel,hideClose=false,confirmation=false,modal=false,panelStyle,initialFocus}:Props) {
  const t=useTranslations('postMenu');
  const panel=useRef<HTMLDivElement>(null);const close=useRef(onClose);const swipe=useRef<number|null>(null);const mounted=useSyncExternalStore(subscribeMounted,()=>true,()=>false);
  useEffect(()=>{close.current=onClose;},[onClose]);
  // Chosen once, before this sheet's own aria-modal panel exists: a confirmation
  // must never become its own portal host on a rerender.
  const [portalHost]=useState<HTMLElement|null>(()=>typeof document==='undefined'?null:document.querySelector<HTMLElement>('[role="dialog"][aria-modal="true"]'));
  useEffect(()=>{
    if(!open||!mounted||!panel.current)return;
    const element=panel.current;const previous=document.activeElement as HTMLElement|null;
    mountedSheets.push(element);
    const releaseScroll=lockBodyScroll();
    const releaseBackground=confirmation||modal?inertOutside(element.parentElement!):()=>{};
    document.documentElement.setAttribute('data-mfa-sheet-open','');
    const top=()=>mountedSheets.at(-1)===element;
    const focusables=()=>[...element.querySelectorAll<HTMLElement>('button:not(:disabled),a[href],input:not(:disabled),textarea:not(:disabled),select:not(:disabled),[tabindex="0"]'),...(!(confirmation||modal)?[...document.querySelectorAll<HTMLElement>('nav[data-pill] a,nav[data-pill] button')]:[])].filter(node=>node.getClientRects().length>0);
    const focus=()=>{((initialFocus?element.querySelector<HTMLElement>(initialFocus):null)??element.querySelector<HTMLElement>('[autofocus]')??focusables()[0]??element).focus();};
    const frame=requestAnimationFrame(focus);
    const key=(event:KeyboardEvent)=>{
      if(!top())return;
      if(event.key==='Escape'){event.preventDefault();event.stopPropagation();close.current();}
      if(event.key==='Tab'){
        // The portal follows the page in DOM order, while the pill belongs to
        // the page. Walk the allowed order explicitly instead of relying on
        // native Tab order to cross those two roots.
        event.preventDefault();
        const nodes=focusables();
        if(!nodes.length){element.focus();return;}
        const current=nodes.indexOf(document.activeElement as HTMLElement);
        const next=current<0?(event.shiftKey?nodes.length-1:0):(current+(event.shiftKey?-1:1)+nodes.length)%nodes.length;
        nodes[next].focus();
      }
    };
    const contain=(event:FocusEvent)=>{if(top()&&!element.contains(event.target as Node)&&(confirmation||modal||!(event.target as HTMLElement)?.closest('nav[data-pill]')))focus();};
    const dismiss=()=>close.current();
    window.addEventListener('keydown',key,true);window.addEventListener('close-sheets',dismiss);document.addEventListener('focusin',contain);
    return()=>{cancelAnimationFrame(frame);mountedSheets.splice(mountedSheets.indexOf(element),1);if(mountedSheets.length===0)document.documentElement.removeAttribute('data-mfa-sheet-open');releaseScroll();releaseBackground();window.removeEventListener('keydown',key,true);window.removeEventListener('close-sheets',dismiss);document.removeEventListener('focusin',contain);previous?.focus();};
  },[open,mounted,confirmation,modal,initialFocus]);
  if(!open||!mounted)return null;
  return createPortal(<div className={`pointer-events-none fixed inset-0 ${confirmation||modal?MODAL_LAYER:'z-40'}`}>
    <button type="button" tabIndex={-1} aria-label={closeLabel??t('closeSheet',{label})} onClick={onClose} className={`pointer-events-auto absolute inset-0 size-full ${confirmation?'bg-scrim':'bg-scrim-32'}`}/>
    <div ref={panel} style={panelStyle} role="dialog" aria-modal={confirmation||modal?true:undefined} aria-label={label} tabIndex={-1} className={`pointer-events-auto absolute inset-x-0 bottom-0 mx-auto flex max-h-[calc(100%-env(safe-area-inset-top))] max-w-phone flex-col overflow-y-auto rounded-t-sheet bg-surface px-screen-x ${confirmation?'gap-[14px] pt-[10px] pb-[calc(40px+env(safe-area-inset-bottom))]':modal?'gap-sheet-gap pt-sheet-top overscroll-contain pb-[calc(24px+env(safe-area-inset-bottom))] [&>*]:shrink-0':'gap-sheet-gap pt-sheet-top pb-[calc(112px+env(safe-area-inset-bottom))]'}`}>
      <div className={`flex ${confirmation?'h-[5px]':hideClose?'h-handle-h':'h-[24px]'} shrink-0 items-start justify-center`} onTouchStart={event=>{swipe.current=event.touches[0].clientY;}} onTouchEnd={event=>{if(swipe.current!==null&&event.changedTouches[0].clientY-swipe.current>50)onClose();swipe.current=null;}}>
        <div aria-hidden="true" className={`${confirmation?'h-[5px]':'h-handle-h'} w-handle-w rounded-circle bg-ring`}/>
        {!hideClose&&!confirmation&&<button type="button" aria-label={closeLabel??t('closeSheet',{label})} className="absolute right-2 top-1 flex size-tap items-center justify-center text-muted" onClick={onClose}><Icon name="close" size={22}/></button>}
      </div>
      {children}
    </div>
  </div>,(portalHost&&portalHost.isConnected?portalHost:document.body));
}
