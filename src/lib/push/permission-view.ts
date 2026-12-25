import type { PushPermissionView } from '@/lib/posts/wait-state';

/** Sync snapshot for non-React callers; cards use usePushPermissionView for registration (#1597 A6). */
export function pushPermissionView(): PushPermissionView {
  if (typeof Notification === 'undefined') return 'unsupported';
  if (Notification.permission === 'denied') return 'denied';
  if (Notification.permission !== 'granted') return 'prompt';
  return 'prompt';
}