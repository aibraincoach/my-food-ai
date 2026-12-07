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
