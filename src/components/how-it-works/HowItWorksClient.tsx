'use client';
import Link from 'next/link';
import {createContext, useContext, useEffect, useState, type ReactNode} from 'react';
import {withSharedReturn, HOW_IT_WORKS_SECTIONS} from '@/lib/auth/shared-return';

// The sections a signed-out person can be reading when they tap Create an account or Sign in.
const SECTIONS = HOW_IT_WORKS_SECTIONS;

const SectionContext = createContext<string>('');

/** Tracks which How-it-works section is in view so the auth links carry it back. */
export function HowItWorksSectionProvider({children}: {children: ReactNode}) {
  const [section, setSection] = useState('');
  useEffect(() => {
    if (typeof IntersectionObserver === 'undefined') return;
    const elements = SECTIONS.map(id => document.getElementById(id)).filter((element): element is HTMLElement => Boolean(element));
    if (!elements.length) return;
    const ratios = new Map<string, number>();
    const observer = new IntersectionObserver(entries => {
      for (const entry of entries) ratios.set(entry.target.id, entry.isIntersecting ? entry.intersectionRatio : 0);
      let best = '';
      let bestRatio = 0;
      for (const id of SECTIONS) {
        const ratio = ratios.get(id) ?? 0;
        if (ratio > bestRatio) { best = id; bestRatio = ratio; }
      }
      setSection(bestRatio >= 0.25 ? best : '');
    }, {threshold: [0, 0.25, 0.5, 0.75, 1]});
    for (const element of elements) observer.observe(element);
    // Returning from Create an account or Sign in can arrive before the browser scrolls to the hash.
    const hash = window.location.hash.slice(1);
    let frame = 0;
    if ((SECTIONS as readonly string[]).includes(hash)) {
      frame = window.requestAnimationFrame(() => document.getElementById(hash)?.scrollIntoView());
    }
    return () => { observer.disconnect(); window.cancelAnimationFrame(frame); };
  }, []);
  return <SectionContext.Provider value={section}>{children}</SectionContext.Provider>;
}

/** Auth link that returns to /how-it-works at the section in view. */
export function HowItWorksReturnLink({base, className, children}: {base: string; className?: string; children: ReactNode}) {
  const section = useContext(SectionContext);
  const target = '/how-it-works' + (section ? '#' + section : '');
  return <Link href={withSharedReturn(base, target)} className={className}>{children}</Link>;
}

/** Signed-in primary action: opens the composer through the app's existing open-entry event. */
export function HowItWorksLogMeal({className, children}: {className?: string; children: ReactNode}) {
  return <button type="button" className={className} onClick={() => window.dispatchEvent(new CustomEvent('open-entry', {detail: {entry: 'camera'}}))}>{children}</button>;
}

/** Short notice after returning from Create an account or Sign in. */
export function HowItWorksNotice({text, raised = false}: {text: string; raised?: boolean}) {
  const [shown, setShown] = useState(true);
  useEffect(() => {
    // Drop ?notice=1 from the address so a reload does not replay the notice; keep the section hash.
    try {
      const url = new URL(window.location.href);
      if (url.searchParams.get('notice') === '1') {
        url.searchParams.delete('notice');
        window.history.replaceState ? window.history.replaceState(null, '', url.pathname + (url.searchParams.toString() ? '?' + url.searchParams.toString() : '') + url.hash) : null;
      }
    } catch { /* keep the notice if the address cannot be rewritten */ }
    const timer = window.setTimeout(() => setShown(false), 6000);
    return () => window.clearTimeout(timer);
  }, []);
  if (!shown) return null;
  return <div role="status" data-how-it-works-notice className={`fixed ${raised ? 'bottom-[calc(100px+env(safe-area-inset-bottom))]' : 'bottom-[calc(28px+env(safe-area-inset-bottom))]'} left-1/2 z-40 flex w-[calc(100%-40px)] max-w-[350px] -translate-x-1/2 items-center gap-3 rounded-card bg-text px-4 py-3 text-[14px] leading-[1.4] text-surface shadow-[0_8px_24px_rgba(26,25,23,0.2)]`}><span className="flex-1">{text}</span></div>;
}
