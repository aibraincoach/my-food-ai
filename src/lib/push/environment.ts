import type { PushPermissionView } from '@/lib/posts/wait-state';

/** Installed PWA / iOS standalone — ordinary browser tabs are not push targets (#1597 A3). */
export function pushClientInstalled(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    Boolean((navigator as Navigator & { standalone?: boolean }).standalone)
  );
}

export function pushClientCapable(): boolean {
  if (typeof window === 'undefined') return false;
  if (!process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY) return false;
  if (!('Notification' in window) || !('PushManager' in window) || !('serviceWorker' in navigator)) return false;
  return true;
}

/** Shared rule for wait cards and PushPrompt (#1597 A3). */
export function syncPushPermissionView(): PushPermissionView {
  if (!pushClientCapable() || !pushClientInstalled()) return 'unsupported';
  if (Notification.permission === 'denied') return 'denied';
  if (Notification.permission !== 'granted') return 'prompt';
  return 'prompt';
}

export const MEAL_PUSH_REGISTRATION_CHANGED = 'meal-push-registration-changed';