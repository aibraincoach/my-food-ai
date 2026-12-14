/** #1772: the + button is in the server HTML and paints before React hydrates.
 * A tap in that gap reached a button with no handler and was lost (WebKit:
 * 11 of 12 cold loads). This inline script, first in <body>, remembers such a
 * tap and stops it there, so it is handled exactly once: NavigationControls
 * opens the menu for it when it mounts, then marks
 * itself ready so later taps go to React alone. */
export const EARLY_PLUS_QUEUED='__mfaPlusQueued';
export const EARLY_PLUS_READY='__mfaPlusReady';
export const EARLY_PLUS_SCRIPT=`document.addEventListener('click',function(e){if(window.${EARLY_PLUS_READY})return;var t=e.target;if(t&&t.closest&&t.closest('#post-menu-toggle')){window.${EARLY_PLUS_QUEUED}=performance.now();e.preventDefault();e.stopPropagation();}},true);`;
/** A tap older than this when the app mounts is dropped, so a very slow load
 * doesn't open the menu long after the person moved on (reviewer 4890c1b4).
 * The emulator's gap between paint and hydration was up to 1.5 s; a real phone
 * is slower, so 5 s keeps the tap a person is still waiting on. */
export const EARLY_PLUS_MAX_MS=5_000;
/** Dispatched on window when a waiting tap should open the menu. */
export const EARLY_PLUS_EVENT='early-plus';
type EarlyWindow=Window&{[EARLY_PLUS_QUEUED]?:number;[EARLY_PLUS_READY]?:boolean};
/** Marks React as in charge of +; true when a recent tap arrived before it was. */
export function takeEarlyPlusTap(target:Window=window,now=performance.now()):boolean{
  const w=target as EarlyWindow;w[EARLY_PLUS_READY]=true;
  const at=w[EARLY_PLUS_QUEUED];delete w[EARLY_PLUS_QUEUED];
  return typeof at==='number'&&now-at<=EARLY_PLUS_MAX_MS;
}
