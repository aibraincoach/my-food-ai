'use client';
import {useEffect} from 'react';
import {createClient} from '@/lib/supabase/client';
import {APP_OPEN_HEARTBEAT_MS} from '@/lib/meal-groups/app-presence';

/** Keeps profiles.app_open_at fresh while the app tab is visible (Round 106 §8). */
export default function AppPresenceBeacon() {
  useEffect(() => {
    let timer: ReturnType<typeof setInterval> | undefined;
    let stopped = false;
    let signedIn = false;
    const clear = () => {
      if (timer) {
        clearInterval(timer);
        timer = undefined;
      }
    };
    const ping = async () => {
      if (stopped || !signedIn) return;
      try {
        const response = await fetch('/api/presence', {method: 'POST', credentials: 'same-origin'});
        if (response.status === 401) {
          signedIn = false;
          clear();
        }
      } catch { /* optional heartbeat */ }
    };
    const start = async () => {
      try {
        const {data: {session}} = await createClient().auth.getSession();
        signedIn = Boolean(session?.user);
      } catch {
        signedIn = false;
      }
      if (!signedIn || stopped || document.visibilityState !== 'visible') return;
      void ping();
      if (!timer) timer = setInterval(() => { void ping(); }, Math.floor(APP_OPEN_HEARTBEAT_MS / 2));
    };
    const onVis = () => {
      if (document.visibilityState === 'visible') void start();
      else clear();
    };
    void start();
    document.addEventListener('visibilitychange', onVis);
    return () => {
      stopped = true;
      document.removeEventListener('visibilitychange', onVis);
      clear();
    };
  }, []);
  return null;
}