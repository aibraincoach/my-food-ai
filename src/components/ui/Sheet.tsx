'use client';
import {spoken} from '@/i18n/phrases';
import {useTranslations} from 'next-intl';
import {useEffect,useRef,useSyncExternalStore,type ReactNode,type CSSProperties} from 'react';
import {createPortal} from 'react-dom';
import {lockBodyScroll} from '@/lib/ui/scroll-lock';
import {MODAL_LAYER,openModalFocus,modalReturnTarget,type FocusReturn} from '@/lib/ui/modal';
import {Icon} from '@/components/ui/Icon';
type Props={open:boolean;onClose:()=>void;children:ReactNode;label:string;closeLabel?:string;hideClose?:boolean;hideHandle?:boolean;confirmation?:boolean;modal?:boolean;panelStyle?:CSSProperties;panelClassName?:string;initialFocus?:string;returnFocus?:FocusReturn};
const mountedSheets:HTMLDivElement[]=[];
const subscribeMounted=()=>()=>{};
/** Default sheets share focus with the pill; modal edits cover it and retain focus inside. Under the last button: 24 px, and on a phone 112 px where the pill lies over the sheet. */
export function Sheet({open,onClose,children,label:title,closeLabel,hideClose=false,hideHandle=false,confirmation=false,modal=false,panelStyle,panelClassName,initialFocus,returnFocus}:Props) {
 const label=spoken(title);
  const t=useTranslations('postMenu');
  const panel=useRef<HTMLDivElement>(null);const close=useRef(onClose);const swipe=useRef<number|null>(null);const mounted=useSyncExternalStore(subscribeMounted,()=>true,()=>false);
  useEffect(()=>{close.current=onClose;},[onClose]);
  // A sheet opened from inside a native modal dialog (the day story, the desktop
  // post dialog) renders into that dialog so it shares its top layer. Its own
  // panel is marked and never becomes its own host on a rerender.
  const portalHost=typeof document==='undefined'||typeof document.querySelector!=='function'?null:document.querySelector<HTMLElement>('[role="dialog"][aria-modal="true"]:not([data-sheet-panel])');
  useEffect(()=>{
    if(!open||!mounted||!panel.current)return;
    const element=panel.current;
    mountedSheets.push(element);
    const releaseScroll=lockBodyScroll();
    document.documentElement.setAttribute('data-mfa-sheet-open','');
    const focus = openModalFocus(element,{
      ...(returnFocus??modalReturnTarget(document.activeElement)),
      boundary:element.parentElement!,modal:confirmation||modal,
      initialFocus:()=> (initialFocus==='[data-sheet-panel]'?element:(initialFocus?element.querySelector<HTMLElement>(initialFocus):null))??element.querySelector<HTMLElement>('[autofocus]'),
      onDismiss:()=>close.current()
    });
    const dismiss=()=>close.current();
    window.addEventListener('close-sheets',dismiss);
    return()=>{mountedSheets.splice(mountedSheets.indexOf(element),1);if(mountedSheets.length===0)document.documentElement.removeAttribute('data-mfa-sheet-open');releaseScroll();window.removeEventListener('close-sheets',dismiss);focus.release();};
  },[open,mounted,confirmation,modal,initialFocus,returnFocus]);
  if(!open||!mounted)return null;
  return createPortal(<div className={`pointer-events-none fixed inset-0 ${confirmation||modal?MODAL_LAYER:'z-40'}`}>
    <button type="button" tabIndex={-1} aria-label={closeLabel??t('closeSheet',{label})} onClick={onClose} className={`pointer-events-auto absolute inset-0 size-full ${confirmation?'bg-scrim':'bg-scrim-32'}`}/>
    <div ref={panel} data-sheet-panel="" style={panelStyle} role="dialog" aria-modal={confirmation||modal?true:undefined} aria-label={label} tabIndex={-1} className={`pointer-events-auto absolute inset-x-0 bottom-0 mx-auto flex max-h-[calc(100%-env(safe-area-inset-top))] max-w-phone flex-col overflow-y-auto rounded-t-sheet bg-surface px-screen-x desktop:pb-[calc(24px+env(safe-area-inset-bottom))] ${confirmation||modal?'pb-[calc(24px+env(safe-area-inset-bottom))]':'pb-[calc(112px+env(safe-area-inset-bottom))]'} ${confirmation?'gap-[14px] pt-[10px] ':modal?'gap-sheet-gap pt-sheet-top':'gap-sheet-gap pt-sheet-top'} ${panelClassName??''}`}>
      {!hideHandle&&<div className={`flex ${confirmation?'h-[5px]':hideClose?'h-handle-h':'h-[24px]'} shrink-0 items-start justify-center`} onTouchStart={event=>{swipe.current=event.touches[0].clientY;}} onTouchEnd={event=>{if(swipe.current!==null&&event.changedTouches[0].clientY-swipe.current>50)onClose();swipe.current=null;}}>
        <div aria-hidden="true" className={`${confirmation?'h-[5px]':'h-handle-h'} w-handle-w rounded-circle bg-ring`}/>
        {!hideClose&&!confirmation&&<button type="button" aria-label={closeLabel??t('closeSheet',{label})} className="absolute right-4 top-4 flex size-tap items-center justify-center rounded-[22px] text-muted focus-visible:outline focus-visible:outline-2 focus-visible:outline-text" onClick={onClose}><Icon name="close" size={22}/></button>}
      </div>}
      {children}
    </div>
  </div>,(portalHost&&portalHost.isConnected?portalHost:document.body));
}
