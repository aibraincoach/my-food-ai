export function navigationScrollTop() {
  // Safari reports positions outside the document during rubber-band scrolling.
  const root = document.scrollingElement ?? document.documentElement;
  const bottom = root.scrollHeight - root.clientHeight;
  return Math.max(0, Math.min(window.scrollY, bottom));
}

export function navigationScrollState(previous: {top: number; downFrom: number; compact: boolean}, top: number) {
  if (top <= 0 || top < previous.top) return {top, downFrom: top, compact: false};
  return {top, downFrom: previous.downFrom, compact: previous.compact || top - previous.downFrom >= 24};
}

/** One scroll tracker per bar: the path effect and a same-tab tap both reset it. */
export function navigationScrollTracker() {
  let state = {top: 0, downFrom: 0, compact: false};
  return {
    reset(top: number) { state = {top, downFrom: top, compact: false}; },
    /** The new compact value when it flips, otherwise null. */
    scroll(top: number) {
      const next = navigationScrollState(state, top), flipped = next.compact !== state.compact;
      state = next;
      return flipped ? next.compact : null;
    },
  };
}

export function resetActiveNavigation(href: string) {
  if (href === '/') window.dispatchEvent(new Event('home-reset'));
  window.scrollTo({top: 0, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth'});
}

/** One active rule for the phone bar and the desktop rail. */
export function isActiveNav(href: string, path: string | null) {
  if (path === null) return false;
  if (href === '/discover' && path === '/search') return true;
  return href === '/' ? path === '/' : path === href || path.startsWith(href + '/');
}

/** The bar stays compact only on the path whose scroll compacted it. */
export function compactFor(compactPath: string | null, pathname: string | null) {
  return compactPath !== null && compactPath === pathname;
}
