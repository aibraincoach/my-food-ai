/** #1772: the + button is in the server HTML and paints before React hydrates.
 * A tap in that gap reached a button with no handler and was lost (WebKit:
 * 11 of 12 cold loads). This inline script, first in <body>, remembers such a
 * tap and stops it there, so it is handled exactly once: NavigationControls
 * opens the menu for it when it mounts, then marks
 * itself ready so later taps go to React alone. */
export const EARLY_PLUS_QUEUED='__mfaPlusQueued';
export const EARLY_PLUS_READY='__mfaPlusReady';
export const EARLY_PLUS_SCRIPT=`document.addEventListener('click',function(e){if(window.${EARLY_PLUS_READY})return;var t=e.target;if(t&&t.closest&&t.closest('#post-menu-toggle')){window.${EARLY_PLUS_QUEUED}=true;e.preventDefault();e.stopPropagation();}},true);`;
type EarlyWindow=Window&{[EARLY_PLUS_QUEUED]?:boolean;[EARLY_PLUS_READY]?:boolean};
/** Marks React as in charge of +; true when a tap arrived before it was. */
export function takeEarlyPlusTap(target:Window=window):boolean{
  const w=target as EarlyWindow;w[EARLY_PLUS_READY]=true;
  const queued=w[EARLY_PLUS_QUEUED]===true;delete w[EARLY_PLUS_QUEUED];return queued;
}
