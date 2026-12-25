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

const focusScopes: {panel:HTMLElement}[] = [];
/** Current modal surface for an announcement that must remain inside its inert boundary. */
export function activeModalPanel():HTMLElement|null{
  const registered=[...focusScopes].reverse().find(scope=>available(scope.panel))?.panel??null;
  // Server-rendered dialogs can be visible before their focus effect registers.
  // Announcements must already live inside that modal accessibility boundary.
  const rendered=[...document.querySelectorAll<HTMLElement>('[role="dialog"][aria-modal="true"]')].filter(available).at(-1)??null;
  if(rendered&&(!registered||!rendered.contains(registered)))return rendered;
  return registered??rendered;
}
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
/** An open list or date picker takes Escape for itself; the sheet around it stays. Older browsers don't know `:open`. */
function pickerOpen(target: EventTarget | null): boolean {
  try { return Boolean((target as Element | null)?.matches?.('select:open,input:open')); } catch { return false; }
}
/** DOM-only focus policy shared by capture and Sheet; callers own open/close state. */
export function openModalFocus(panel: HTMLElement, options: FocusReturn & {
  boundary?: HTMLElement; modal?: boolean; initialFocus?: () => HTMLElement | null;
  onDismiss: () => void; dismissPhase?: 'capture' | 'bubble';
}): {release: () => void; updatePanel: (next:HTMLElement,boundary?:HTMLElement) => void} {
  const modal = options.modal !== false;
  let releaseBackground = modal ? inertOutside(options.boundary ?? panel) : () => {};
  const scope={panel};
  focusScopes.push(scope);
  const top = () => focusScopes.at(-1) === scope;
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
  // Capture lets descendant widgets consume Escape; Sheet retains its existing phase.
  const dismissCapture=options.dismissPhase!=='bubble';
  const dismiss=(event:KeyboardEvent)=>{
    if(!top()||event.defaultPrevented||event.isComposing||event.key!=='Escape'||pickerOpen(event.target))return;
    event.preventDefault();event.stopPropagation();options.onDismiss();
  };
  window.addEventListener('keydown',key,true);window.addEventListener('keydown',dismiss,dismissCapture);document.addEventListener('focusin',contain);
  let released = false;
  return {updatePanel:(next,boundary=next)=>{
    if(released||next===panel)return;
    // Acquire the new path before releasing the old one: root swaps keep the
    // background locked continuously and preserve this scope's nesting order.
    const releasePrevious=releaseBackground;
    releaseBackground=modal?inertOutside(boundary):()=>{};
    panel=next;scope.panel=next;
    releasePrevious();
    if(top()&&!panel.contains(document.activeElement))focus();
  },release:()=>{
    if (released) return;
    released = true;cancelAnimationFrame(frame);
    const wasTop = top();focusScopes.splice(focusScopes.indexOf(scope),1);
    window.removeEventListener('keydown',key,true);window.removeEventListener('keydown',dismiss,dismissCapture);document.removeEventListener('focusin',contain);
    releaseBackground();
    if (!wasTop) return;
    if (focusElement(options.trigger)) return;
    if (focusElement(options.fallback?.() ?? null,true)) return;
    // An outer dialog must retain focus when a nested opener has disappeared.
    const outer = focusScopes.at(-1);
    if (outer) {focusElement(outer.panel,true);return;}
    for (const heading of document.querySelectorAll<HTMLElement>('main h1,main [role="heading"],h1')) if (focusElement(heading,true)) break;
  }};
}

type BackdropEvent={target:EventTarget|null;currentTarget:EventTarget|null};
/** Dismiss only a complete backdrop tap; drag clicks can target a common ancestor. */
export function backdropDismiss(onDismiss?:()=>void){
  let startedOutside=false,endedOutside=false;
  return{
    onPointerDown(event:BackdropEvent & {button:number;isPrimary?:boolean}){
      startedOutside=event.button===0&&event.isPrimary!==false&&event.target===event.currentTarget;
      endedOutside=false;
    },
    onPointerUp(event:BackdropEvent & {button:number;isPrimary?:boolean}){
      endedOutside=startedOutside&&event.button===0&&event.isPrimary!==false&&event.target===event.currentTarget;
    },
    onPointerCancel(){startedOutside=false;endedOutside=false;},
    onClick(event:BackdropEvent){
      const dismiss=startedOutside&&endedOutside&&event.target===event.currentTarget;
      startedOutside=false;endedOutside=false;
      if(dismiss)onDismiss?.();
      return dismiss;
    }
  };
}
