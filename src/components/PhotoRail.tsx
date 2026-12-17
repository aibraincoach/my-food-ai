'use client';
import {useRef, type ReactNode} from 'react';
import {useTranslations} from 'next-intl';

// #1732 Part 1: one swipe rail for the feed card and the meal page (and the
// whole-photo view). Scroll-snap row the finger carries sideways, which slide
// is showing, desktop-only Previous/Next buttons and the arrow keys. The
// owner's Add-a-photo/Leftovers tile is passed as the last slide by the caller.
// Not yet wired: Carousel and OutlineOverlay move onto this piece next.
export default function PhotoRail({count, index, onIndexChange, locked = false, label, children, desktopArrows = true}: {
  count: number;
  index: number;
  onIndexChange: (index: number) => void;
  locked?: boolean;
  label?: string;
  children: ReactNode;
  desktopArrows?: boolean;
}) {
  const t = useTranslations('post');
  const rail = useRef<HTMLDivElement>(null);
  const last = Math.max(0, count - 1);
  const move = (step: number) => {
    const element = rail.current;
    if (!element || locked) return;
    const next = Math.max(0, Math.min(last, index + step));
    element.scrollTo({left: next * element.clientWidth, behavior: 'smooth'});
  };
  return <div className="group relative">
    <div ref={rail} onKeyDown={event => {
      if (locked || !matchMedia('(min-width:1024px)').matches) return;
      if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') { event.preventDefault(); move(event.key === 'ArrowRight' ? 1 : -1); }
    }} onScroll={event => {
      const element = event.currentTarget;
      onIndexChange(Math.max(0, Math.min(last, Math.round(element.scrollLeft / element.clientWidth))));
    }} className="flex snap-x snap-mandatory overflow-x-auto" style={locked ? {touchAction: 'none'} : undefined} aria-label={label ?? t('mealPhotos')} tabIndex={0}>
      {children}
    </div>
    {desktopArrows && last > 0 && <>
      <button type="button" aria-label={t('previousSlide')} disabled={index === 0} onClick={() => move(-1)} className="absolute left-3 top-1/2 hidden size-8 -translate-y-1/2 items-center justify-center rounded-circle bg-surface-94 text-xl text-text opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100 disabled:invisible desktop:flex">‹</button>
      <button type="button" aria-label={t('nextSlide')} disabled={index >= last} onClick={() => move(1)} className="absolute right-3 top-1/2 hidden size-8 -translate-y-1/2 items-center justify-center rounded-circle bg-surface-94 text-xl text-text opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100 disabled:invisible desktop:flex">›</button>
    </>}
  </div>;
}
