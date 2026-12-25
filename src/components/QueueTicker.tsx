"use client";
import {abortSignals} from '@/lib/cancellation';

import { useEffect } from "react";
// Wake on user activity; the minute cron recovers due work without tab polling.
export default function QueueTicker() {
  useEffect(() => {
    let cancelled = false;
    let running = false;
    let requested = false;
    const tick = async () => {
      if (cancelled) return;
      if (running) { requested = true; return; }
      running = true;
      try {
        const tickResponse = await fetch("/api/jobs/tick", { keepalive: true, cache: "no-store", signal: abortSignals.timeout(10000) });
        if (!tickResponse.ok || cancelled) return;
        await tickResponse.json();
      } catch { /* The cron wake still recovers due work after a failed tick. */ }
      finally {
        running = false;
        if (!cancelled) {
          if (requested) { requested = false; void tick(); }
        }
      }
    };
    const wake = () => { void tick(); };
    const events = ["focus", "post-created", "upload-started", "upload-finished"];
    events.forEach(event => window.addEventListener(event, wake));
    wake();
    return () => {
      cancelled = true;
      events.forEach(event => window.removeEventListener(event, wake));
    };
  }, []);
  return null;
}