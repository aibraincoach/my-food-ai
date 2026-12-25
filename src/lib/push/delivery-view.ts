'use client';

import { useEffect, useState } from 'react';
import type { PushPermissionView } from '@/lib/posts/wait-state';
import { pushOwnerKey } from '@/lib/push/lifecycle';

/** Registered for this account on this device (#1597 A6). */
export async function resolvePushDeliveryView(accountId: string | null): Promise<PushPermissionView> {
  if (typeof Notification === 'undefined') return 'unsupported';
  if (Notification.permission === 'denied') return 'denied';
  if (Notification.permission !== 'granted') return 'prompt';
  try {
    const owner = localStorage.getItem(pushOwnerKey);
    if (!accountId || !owner || owner !== accountId) return 'prompt';
    if (!('serviceWorker' in navigator)) return 'prompt';
    const registration = await navigator.serviceWorker.getRegistration();
    const subscription = await registration?.pushManager?.getSubscription();
    return subscription ? 'on' : 'prompt';
  } catch {
    return 'prompt';
  }
}

export function usePushDeliveryView(accountId: string | null | undefined): PushPermissionView {
  const [view, setView] = useState<PushPermissionView>(() => {
    if (typeof Notification === 'undefined') return 'unsupported';
    if (Notification.permission === 'denied') return 'denied';
    return 'prompt';
  });

  useEffect(() => {
    let cancelled = false;
    void resolvePushDeliveryView(accountId ?? null).then((next) => {
      if (!cancelled) setView(next);
    });
    const refresh = () => {
      void resolvePushDeliveryView(accountId ?? null).then((next) => {
        if (!cancelled) setView(next);
      });
    };
    window.addEventListener('focus', refresh);
    window.addEventListener('push-subscription-changed', refresh);
    return () => {
      cancelled = true;
      window.removeEventListener('focus', refresh);
      window.removeEventListener('push-subscription-changed', refresh);
    };
  }, [accountId]);

  return view;
}