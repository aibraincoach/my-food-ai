import type { PushPermissionView } from '@/lib/posts/wait-state';
import { pushOwnerKey } from '@/lib/push/lifecycle';

/** Map browser notification permission to wait-card leave-line variants (#1597 A6). */
export function pushPermissionView(): PushPermissionView {
  if (typeof Notification === 'undefined') return 'unsupported';
  if (Notification.permission === 'denied') return 'denied';
  if (Notification.permission !== 'granted') return 'prompt';
  try {
    const owner = localStorage.getItem(pushOwnerKey);
    if (!owner) return 'prompt';
  } catch {
    return 'prompt';
  }
  return 'on';
}