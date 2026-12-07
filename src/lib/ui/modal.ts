/** Modal sheets and capture stay above the navigation pill, including nested sheets. */
export const MODAL_LAYER = 'z-[80]';
const locks = new WeakMap<HTMLElement, {users:number; original:boolean}>();

/** Keep the portal's ancestor path active while making the rest of the page inert. */
export function inertOutside(portal: HTMLElement): () => void {
  const blocked: HTMLElement[] = [];
  for (let current: HTMLElement | null = portal; current?.parentElement; current = current.parentElement) {
    for (const sibling of current.parentElement.children) {
      if (sibling === current || !(sibling instanceof HTMLElement)) continue;
      const lock = locks.get(sibling) ?? {users:0, original:sibling.inert};
      lock.users++;
      locks.set(sibling, lock);
      sibling.inert = true;
      blocked.push(sibling);
    }
  }
  let released = false;
  return () => {
    if (released) return;
    released = true;
    // Retain detached portal siblings until release too; their original state survives removal.
    for (const element of blocked) {
      const lock = locks.get(element)!;
      if (--lock.users === 0) {
        element.inert = lock.original;
        locks.delete(element);
      }
    }
  };
}

const focusScopes: HTMLElement[] = [];
const controlSelector = 'button:not(:disabled),a[href],input:not(:disabled):not([type="file"]),textarea:not(:disabled),select:not(:disabled),summary,[tabindex]';
function available(element: HTMLElement | null): element is HTMLElement {
  return Boolean(element?.isConnected && !element.closest('[inert],[hidden]') &&
    !element.matches(':disabled') && element.getClientRects().length &&
    getComputedStyle(element).visibility !== 'hidden');
}
/** A fallback landmark may need tabindex; restore its authored value on blur. */
function focusElement(element: HTMLElement | null, landmark = false): boolean {
  if (!available(element) || (!landmark && !element.matches(controlSelector))) return false;
  const temporary = landmark && !element.hasAttribute('tabindex');
  if (temporary) element.setAttribute('tabindex', '-1');
  element.focus({preventScroll:true});
  if (temporary) {
    if (document.activeElement === element) element.addEventListener('blur', () => element.removeAttribute('tabindex'), {once:true});
    else element.removeAttribute('tabindex');
  }
  return document.activeElement === element;
}
export type FocusReturn = {trigger: HTMLElement | null; fallback?: () => HTMLElement | null};
/** Capture the logical opener before a menu item disappears. */
export function modalReturnTarget(active: Element | null): FocusReturn {
  const element = active instanceof HTMLElement ? active : null;
  const menu = element?.closest('details');
  const trigger = menu?.querySelector<HTMLElement>('summary') ?? element;
  const card = element?.closest<HTMLElement>('[data-post-id],[data-desktop-post]') ?? null;
  const postId = card?.getAttribute('data-post-id') ?? card?.getAttribute('data-desktop-post');
  return {trigger, fallback:()=>{
    if (card?.isConnected || !postId) return card;
    return [...document.querySelectorAll<HTMLElement>('[data-post-id],[data-desktop-post]')]
      .find(node=>node.isConnected&&(node.getAttribute('data-post-id')??node.getAttribute('data-desktop-post'))===postId)??null;
  }};
}
/** DOM-only focus policy shared by capture and Sheet; callers own open/close state. */
export function openModalFocus(panel: HTMLElement, options: FocusReturn & {
  boundary?: HTMLElement; modal?: boolean; initialFocus?: () => HTMLElement | null;
  onDismiss: () => void;
}): {release: () => void} {
  const modal = options.modal !== false;
  const releaseBackground = modal ? inertOutside(options.boundary ?? panel) : () => {};
  focusScopes.push(panel);
  const top = () => focusScopes.at(-1) === panel;
  const controls = () => [
    ...panel.querySelectorAll<HTMLElement>(controlSelector),
    ...(!modal ? document.querySelectorAll<HTMLElement>('nav[data-pill] a,nav[data-pill] button') : [])
  ].filter(element => available(element) && element.tabIndex >= 0);
  const focus = () => {
    if (!focusElement(options.initialFocus?.() ?? null) && !focusElement(controls()[0] ?? null)) focusElement(panel, true);
  };
  const frame = requestAnimationFrame(()=>{if(top())focus();});
  const key = (event: KeyboardEvent) => {
    if (!top() || event.defaultPrevented) return;
    if (event.key === 'Escape') {event.preventDefault();event.stopPropagation();options.onDismiss();}
    if (event.key === 'Tab') {
      event.preventDefault();
      const nodes = controls(), current = nodes.indexOf(document.activeElement as HTMLElement);
      const next = current < 0 ? (event.shiftKey ? nodes.length-1 : 0) : (current+(event.shiftKey?-1:1)+nodes.length)%nodes.length;
      if (!focusElement(nodes[next] ?? null)) focusElement(panel, true);
    }
  };
  const contain = (event: FocusEvent) => {
    if (top() && !panel.contains(event.target as Node) && (modal || !(event.target as HTMLElement)?.closest('nav[data-pill]'))) focus();
  };
  window.addEventListener('keydown',key,true);document.addEventListener('focusin',contain);
  let released = false;
  return {release:()=>{
    if (released) return;
    released = true;cancelAnimationFrame(frame);
    const wasTop = top();focusScopes.splice(focusScopes.indexOf(panel),1);
    window.removeEventListener('keydown',key,true);document.removeEventListener('focusin',contain);
    releaseBackground();
    if (!wasTop) return;
    if (focusElement(options.trigger)) return;
    if (focusElement(options.fallback?.() ?? null,true)) return;
    // An outer dialog must retain focus when a nested opener has disappeared.
    const outer = focusScopes.at(-1);
    if (outer) {focusElement(outer,true);return;}
    for (const heading of document.querySelectorAll<HTMLElement>('main h1,main [role="heading"],h1')) if (focusElement(heading,true)) break;
  }};
}
