import type { PushPermissionView } from '@/lib/posts/wait-state';

/** Map browser notification permission to wait-card leave-line variants (#1597). */
export function pushPermissionView(): PushPermissionView {
  if (typeof Notification === 'undefined') return 'unsupported';
  if (Notification.permission === 'granted') return 'on';
  if (Notification.permission === 'denied') return 'denied';
  return 'prompt';
}