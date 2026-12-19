'use client';
import {useEffect, useRef, type ReactNode} from 'react';
import {useTranslations} from 'next-intl';

// #1732 Part 1: one swipe rail for the feed card and the meal page. A scroll-snap
// row that the finger (phone) or a horizontal wheel/trackpad (desktop) carries
// sideways, and which slide is showing. The owner's Add-a-photo/Leftovers tile
// is passed as the last slide by the caller. There are no Previous/Next buttons
// and no arrow-key navigation on any screen size (RT, Dec 19): the detail page
// uses the same swipe rail as the feed card.
export default function PhotoRail({count, index, onIndexChange, locked = false, label, children}: {
  count: number;
  index: number;
  onIndexChange: (index: number) => void;
  locked?: boolean;
  label?: string;
  children: ReactNode;
}) {
  const t = useTranslations('post');
  const rail = useRef<HTMLDivElement>(null);
  const last = Math.max(0, count - 1);
  // A change from the parent (a photo removed, a clamped index) moves the rail too.
  useEffect(() => {
    const element = rail.current;
    if (!element || !element.clientWidth || locked) return;
    const showing = Math.max(0, Math.min(last, Math.round(element.scrollLeft / element.clientWidth)));
    if (showing !== index) element.scrollTo({left: index * element.clientWidth, behavior: 'auto'});
  }, [index, count, last, locked]);
  // While locked (drawing an outline) no input moves the rail: touch is
  // stopped by touch-action, and horizontal wheel/trackpad scroll is blocked.
  useEffect(() => {
    const element = rail.current;
    if (!element || !locked) return;
    const onWheel = (event: WheelEvent) => { if (event.deltaX !== 0) event.preventDefault(); };
    element.addEventListener('wheel', onWheel, {passive: false});
    return () => element.removeEventListener('wheel', onWheel);
  }, [locked]);
  // The rail is the element the caller lays out (a grid column in the desktop
  // dialog): min-w-0 keeps a flex row of shrink-0 slides from widening it.
  return <div ref={rail} onScroll={event => {
    const element = event.currentTarget;
    if (!element.clientWidth || locked) return;
    onIndexChange(Math.max(0, Math.min(last, Math.round(element.scrollLeft / element.clientWidth))));
  }} className={`flex min-w-0 snap-x snap-mandatory ${locked ? 'overflow-x-hidden' : 'overflow-x-auto'}`} style={locked ? {touchAction: 'none'} : undefined} aria-label={label ?? t('mealPhotos')} tabIndex={0}>
    {children}
  </div>;
}
