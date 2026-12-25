'use client';

import { useEffect, useState } from 'react';
import { createClient } from '@/lib/supabase/client';
import type { PushPermissionView } from '@/lib/posts/wait-state';
import { pushOwnerKey, withPushLock } from '@/lib/push/lifecycle';

function readOwnerKey(): string | null {
  try {
    return localStorage.getItem(pushOwnerKey);
  } catch {
    return null;
  }
}

async function resolveView(): Promise<PushPermissionView> {
  if (typeof Notification === 'undefined') return 'unsupported';
  if (Notification.permission === 'denied') return 'denied';
  if (Notification.permission !== 'granted') return 'prompt';
  if (!('serviceWorker' in navigator) || !('PushManager' in window)) return 'prompt';
  try {
    const registration = await navigator.serviceWorker.getRegistration();
    const subscription = await registration?.pushManager?.getSubscription();
    const {
      data: { session },
    } = await createClient().auth.getSession();
    const account = session?.user?.id ?? null;
    if (!subscription || !account || readOwnerKey() !== account) return 'prompt';
    return 'on';
  } catch {
    return 'prompt';
  }
}

/** Browser permission plus this device's push registration for the signed-in account (#1597 A6). */
export function usePushPermissionView(): PushPermissionView {
  const [view, setView] = useState<PushPermissionView>(() => {
    if (typeof Notification === 'undefined') return 'unsupported';
    if (Notification.permission === 'denied') return 'denied';
    if (Notification.permission !== 'granted') return 'prompt';
    return 'prompt';
  });

  useEffect(() => {
    let cancelled = false;
    const refresh = () => {
      void withPushLock(async () => {
        const next = await resolveView();
        if (!cancelled) setView(next);
      }).catch(() => {});
    };
    refresh();
    const onPushChange = () => refresh();
    window.addEventListener('post-created', onPushChange);
    window.addEventListener('meal-push-prompt-open', onPushChange);
    window.addEventListener('post-feedback', onPushChange);
    return () => {
      cancelled = true;
      window.removeEventListener('post-created', onPushChange);
      window.removeEventListener('meal-push-prompt-open', onPushChange);
      window.removeEventListener('post-feedback', onPushChange);
    };
  }, []);

  return view;
}