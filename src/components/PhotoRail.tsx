'use client';
import {useEffect, useRef, type ReactNode} from 'react';
import {useTranslations} from 'next-intl';

// #1732 Part 1: one swipe rail for the feed card and the meal page (and the
// whole-photo view). Scroll-snap row the finger carries sideways, which slide
// is showing, desktop-only Previous/Next buttons and the arrow keys. The
// owner's Add-a-photo/Leftovers tile is passed as the last slide by the caller.
export default function PhotoRail({count, index, onIndexChange, locked = false, label, children, desktopArrows = true, windowKeys = false}: {
  count: number;
  index: number;
  onIndexChange: (index: number) => void;
  locked?: boolean;
  label?: string;
  children: ReactNode;
  desktopArrows?: boolean;
  windowKeys?: boolean;
}) {
  const t = useTranslations('post');
  const rail = useRef<HTMLDivElement>(null);
  const last = Math.max(0, count - 1);
  // Rapid Next/Previous taps stack on the pending target, not only the index prop.
  const target = useRef<number | null>(null);
  useEffect(() => { if (target.current !== null && index === target.current) target.current = null; }, [index]);
  useEffect(() => { target.current = null; }, [count]);
  const move = (step: number) => {
    const element = rail.current;
    if (!element || locked) return;
    const base = target.current ?? index;
    const next = Math.max(0, Math.min(last, base + step));
    if (next === index) {
      // A boundary tap (Previous at slide 0, Next on the last slide) cancels a
      // pending smooth scroll back to the shown slide and never leaves a target.
      const hadTarget = target.current !== null;
      target.current = null;
      if (hadTarget) element.scrollTo({left: index * element.clientWidth, behavior: 'smooth'});
      return;
    }
    target.current = next;
    element.scrollTo({left: next * element.clientWidth, behavior: 'smooth'});
  };
  // A change from the parent (a photo removed, a clamped index) moves the rail too.
  // While a smooth scroll to the pending target is in flight, mid-scroll index
  // reports must not snap the rail back to an intermediate slide.
  useEffect(() => {
    const element = rail.current;
    if (!element || !element.clientWidth || locked) return;
    if (target.current !== null) return;
    const showing = Math.max(0, Math.min(last, Math.round(element.scrollLeft / element.clientWidth)));
    if (showing !== index) element.scrollTo({left: index * element.clientWidth, behavior: 'auto'});
  }, [index, count, last, locked]);
  // Any manual input (touch, pointer, wheel) cancels a pending target; the
  // scroll settling also clears it so a later click starts from what is shown.
  useEffect(() => {
    const element = rail.current;
    if (!element) return;
    const cancel = () => { target.current = null; };
    element.addEventListener('pointerdown', cancel);
    element.addEventListener('touchstart', cancel, {passive: true});
    element.addEventListener('wheel', cancel, {passive: true});
    element.addEventListener('scrollend', cancel);
    return () => {
      element.removeEventListener('pointerdown', cancel);
      element.removeEventListener('touchstart', cancel);
      element.removeEventListener('wheel', cancel);
      element.removeEventListener('scrollend', cancel);
    };
  }, []);
  const moveRef = useRef(move);
  useEffect(() => { moveRef.current = move; });
  // While locked (drawing an outline) no input moves the rail: touch is
  // stopped by touch-action, and horizontal wheel/trackpad scroll is blocked.
  useEffect(() => {
    const element = rail.current;
    if (!element || !locked) return;
    const onWheel = (event: WheelEvent) => { if (event.deltaX !== 0) event.preventDefault(); };
    element.addEventListener('wheel', onWheel, {passive: false});
    return () => element.removeEventListener('wheel', onWheel);
  }, [locked]);
  useEffect(() => {
    if (!windowKeys) return;
    const key = (event: KeyboardEvent) => {
      if (event.defaultPrevented || locked || !matchMedia('(min-width:1024px)').matches) return;
      const focused = event.target as HTMLElement | null;
      if (focused?.closest('input,textarea,select,[contenteditable="true"]')) return;
      const dialog = focused?.closest('[role="dialog"]');
      if (dialog && !dialog.classList.contains('desktop-post-dialog')) return;
      const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
      if (!step) return;
      event.preventDefault();
      moveRef.current(step);
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [windowKeys, locked]);
  return <div className="group relative">
    <div ref={rail} onKeyDown={event => {
      if (locked || !matchMedia('(min-width:1024px)').matches) return;
      if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') { event.preventDefault(); move(event.key === 'ArrowRight' ? 1 : -1); }
    }} onScroll={event => {
      const element = event.currentTarget;
      if (!element.clientWidth || locked) return;
      onIndexChange(Math.max(0, Math.min(last, Math.round(element.scrollLeft / element.clientWidth))));
    }} className={`flex snap-x snap-mandatory ${locked ? 'overflow-x-hidden' : 'overflow-x-auto'}`} style={locked ? {touchAction: 'none'} : undefined} aria-label={label ?? t('mealPhotos')} tabIndex={0}>
      {children}
    </div>
    {desktopArrows && last > 0 && <>
      <button type="button" aria-label={t('previousSlide')} disabled={locked || index === 0} onClick={() => move(-1)} className="absolute left-3 top-1/2 hidden size-8 -translate-y-1/2 items-center justify-center rounded-circle bg-surface-94 text-xl text-text opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100 disabled:invisible desktop:flex">‹</button>
      <button type="button" aria-label={t('nextSlide')} disabled={locked || index >= last} onClick={() => move(1)} className="absolute right-3 top-1/2 hidden size-8 -translate-y-1/2 items-center justify-center rounded-circle bg-surface-94 text-xl text-text opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100 disabled:invisible desktop:flex">›</button>
    </>}
  </div>;
}
