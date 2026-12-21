'use client';
import {useEffect} from 'react';
import {APP_OPEN_HEARTBEAT_MS} from '@/lib/meal-groups/app-presence';

/** Keeps profiles.app_open_at fresh while the app tab is visible (Round 106 §8). */
export default function AppPresenceBeacon() {
  useEffect(() => {
    let timer: ReturnType<typeof setInterval> | undefined;
    const ping = () => { void fetch('/api/presence', {method: 'POST', credentials: 'same-origin'}).catch(() => undefined); };
    const onVis = () => {
      if (document.visibilityState === 'visible') {
        ping();
        if (!timer) timer = setInterval(ping, Math.floor(APP_OPEN_HEARTBEAT_MS / 2));
      } else if (timer) {
        clearInterval(timer);
        timer = undefined;
      }
    };
    onVis();
    document.addEventListener('visibilitychange', onVis);
    return () => {
      document.removeEventListener('visibilitychange', onVis);
      if (timer) clearInterval(timer);
    };
  }, []);
  return null;
}