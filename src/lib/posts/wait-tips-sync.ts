/** Cross-instance sync for #1597 wait tips (same meal on feed + detail, forever dismiss). */

export const MEAL_TIP_DISMISS_EVENT = 'wait-tip-meal-dismiss';
export const FOREVER_TIP_DISMISS_EVENT = 'wait-tips-forever';
export const FOREVER_TIP_BAR_EVENT = 'wait-tips-forever-bar';

export function mealTipDismissStorageKey(postId: string) {
  return `wait-tip-dismissed:${postId}`;
}

export function readMealTipDismissed(postId: string) {
  try {
    return localStorage.getItem(mealTipDismissStorageKey(postId)) === '1';
  } catch {
    return false;
  }
}

export function dismissMealTip(postId: string) {
  try {
    localStorage.setItem(mealTipDismissStorageKey(postId), '1');
  } catch {
    /* ignore */
  }
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent(MEAL_TIP_DISMISS_EVENT, { detail: { postId } }));
}

export function dismissWaitTipsForever() {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent(FOREVER_TIP_DISMISS_EVENT));
}

export function showWaitTipsForeverBar() {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent(FOREVER_TIP_BAR_EVENT));
}

export function subscribeWaitTipSync(
  postId: string,
  onChange: () => void,
): () => void {
  if (typeof window === 'undefined') return () => {};
  const onMeal = (event: Event) => {
    const detail = (event as CustomEvent<{ postId?: string }>).detail;
    if (detail?.postId === postId) onChange();
  };
  const onForever = () => onChange();
  window.addEventListener(MEAL_TIP_DISMISS_EVENT, onMeal);
  window.addEventListener(FOREVER_TIP_DISMISS_EVENT, onForever);
  return () => {
    window.removeEventListener(MEAL_TIP_DISMISS_EVENT, onMeal);
    window.removeEventListener(FOREVER_TIP_DISMISS_EVENT, onForever);
  };
}