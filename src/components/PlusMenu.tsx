"use client";
import {useTranslations} from 'next-intl';

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Icon, type IconName } from "@/components/ui/Icon";
import { tokens } from "@/lib/theme/tokens";

export type PostEntry = "camera" | "text" | "drink" | "coffee" | "saved";
// The pill becomes non-inert when the close state commits. Restore focus after it.
const focusToggle=()=>{requestAnimationFrame(()=>document.getElementById("post-menu-toggle")?.focus());};
export default function PlusMenu({ open, onClose }: { open: boolean; onClose: () => void }) {
 const t=useTranslations('navigation');
 const entries: { entry: PostEntry; label: string; icon: IconName; angle: number }[] = [
  { entry: "camera", label: t('camera'), icon: "entry-camera", angle: 160 },
  { entry: "text", label: t('text'), icon: "entry-text", angle: 125 },
  { entry: "drink", label: t('drink'), icon: "entry-drink", angle: 90 },
  { entry: "coffee", label: t('coffee'), icon: "entry-coffee", angle: 55 },
  { entry: "saved", label: t('saved'), icon: "bookmark", angle: 20 },
];

  const ref = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  const [centre, setCentre] = useState({x: 0, y: 0});
  useLayoutEffect(() => {
    const position = () => { const box = document.getElementById("post-menu-toggle")?.getBoundingClientRect(); if(box) setCentre({x:box.left+box.width/2,y:box.top+box.height/2}); };
    position(); window.addEventListener("resize",position); window.addEventListener("scroll",position);
    return () => {window.removeEventListener("resize",position);window.removeEventListener("scroll",position);};
  }, [open]);
  useEffect(() => {
    const frame = requestAnimationFrame(() => setVisible(open));
    const previousOverflow = document.body.style.overflow;
    if (open) document.body.style.overflow = "hidden";
    const key = (event: KeyboardEvent) => {
      if(event.key === "Escape") {event.preventDefault();onClose();focusToggle();}
      if(event.key === "Tab" && open) {
        const buttons = [...(ref.current?.querySelectorAll<HTMLButtonElement>('button:not([tabindex="-1"])') ?? [])];
        const first = buttons[0], last = buttons.at(-1);
        if (!buttons.includes(document.activeElement as HTMLButtonElement) || (event.shiftKey && document.activeElement === first)) {event.preventDefault();(event.shiftKey ? last : first)?.focus();}
        else if (!event.shiftKey && document.activeElement === last) {event.preventDefault();first?.focus();}
      }
    };
    if(open) window.addEventListener("keydown",key);
    return () => {cancelAnimationFrame(frame);window.removeEventListener("keydown",key);if(open)document.body.style.overflow=previousOverflow;};
  }, [open,onClose]);
  useEffect(() => { if(open) {const timer=setTimeout(()=>{if(document.activeElement === document.getElementById("post-menu-toggle") || document.activeElement === document.body)ref.current?.querySelector<HTMLButtonElement>("button[data-entry]")?.focus();},360);return()=>clearTimeout(timer);} },[open]);
  const dismiss = () => {onClose();focusToggle();};
  return <div ref={ref} id="post-menu" role="group" aria-label={t('newPost')} aria-hidden={!open} inert={!open} className="fixed inset-0 z-40" style={{pointerEvents:open?"auto":"none"}}>
    <button tabIndex={-1} aria-label={t('closeMenu')} onClick={dismiss} className="absolute inset-0 h-full w-full" style={{background:tokens.colors['scrim-light'],opacity:visible?1:0,transition:`opacity ${open?160:220}ms`}} />
    <button aria-label={t('closeMenu')} onClick={dismiss} className="fixed flex h-tap w-tap items-center justify-center rounded-circle bg-text text-surface" style={{left:centre.x-tokens.spacing.tap/2,top:centre.y-tokens.spacing.tap/2,opacity:visible?1:0,transition:"opacity 160ms"}}><Icon name="plus" style={{transform:"rotate(45deg)"}} /></button>
    {entries.map(({entry,label,icon,angle},index)=>{
      const radius=tokens.spacing['table-row']*5;
      const radians=angle*Math.PI/180;
      const size=tokens.spacing.tap+tokens.spacing.grid*2;
      const x=Math.cos(radians)*radius;
      const y=-Math.sin(radians)*radius;
      return <button key={entry} data-entry={entry} aria-label={label} onClick={()=>{onClose();window.dispatchEvent(new CustomEvent("open-entry",{detail:{entry,returnFocus:document.getElementById("post-menu-toggle")}}));}}
        className="fixed flex flex-col items-center justify-center rounded-circle"
        style={{left:centre.x+x-size/2,top:centre.y+y-size/2,width:size,height:size}}>
        {/* Keep the hit target fixed; only the pointer-transparent visual moves. */}
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center rounded-circle"
          style={{background:tokens.colors.white,boxShadow:'var(--color-shadow-entry)',color:tokens.colors.text,opacity:visible?1:0,transform:`translate(${visible?0:-x}px,${visible?0:-y}px) scale(${visible?1:0.7}) rotate(${visible?0:-60}deg)`,transition:`transform ${open?360:220}ms cubic-bezier(0.34,1.3,0.64,1), opacity ${open?160:220}ms`,transitionDelay:open?`${index*30}ms`:"0ms"}}>
        <span className="absolute bottom-full mb-2 whitespace-nowrap text-meta font-medium text-text" style={{opacity:visible?1:0,transition:"opacity 100ms",transitionDelay:open?`${260+index*30}ms`:"0ms"}}>{label}</span>
        <Icon name={icon} size={tokens.spacing['item-row']} />
        </div>
        {/* The label's hit area stays at its final place along with the circle. */}
        <span aria-hidden="true" data-entry-label-target className="absolute bottom-full mb-2 whitespace-nowrap text-meta font-medium opacity-0">{label}</span>
      </button>;
    })}
  </div>;
}
