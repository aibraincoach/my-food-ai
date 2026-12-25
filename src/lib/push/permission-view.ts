import { syncPushPermissionView } from '@/lib/push/environment';
import type { PushPermissionView } from '@/lib/posts/wait-state';

/** Sync snapshot for non-React callers; cards use usePushPermissionView for registration (#1597). */
export function pushPermissionView(): PushPermissionView {
  return syncPushPermissionView();
}