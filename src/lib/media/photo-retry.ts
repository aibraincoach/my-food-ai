'use client';
import {useCallback, useEffect, useState} from 'react';

// #1848: a meal photo that fails to load is tried again at the same address
// after 1 s, 3 s and 8 s. While a try is waiting the caller shows its empty
// photo box (not the browser's broken-picture mark); only after the last try
// fails is the failure shown. A photo that loads on a later try clears it.
// One hook for every place that draws a meal photo: MealPhoto (Carousel),
// PostOpenFrame, OutlineOverlay and StoryPlayer.
export const PHOTO_RETRY_DELAYS_MS = [1000, 3000, 8000] as const;

type PhotoRetryPhase = 'ok' | 'waiting' | 'failed';
type PhotoRetryState = {src: string; attempt: number; failures: number; phase: PhotoRetryPhase};
export type PhotoRetry = {
  src: string;
  attempt: number;
  // Between a failure and the next try: hide the image and show the empty box.
  retrying: boolean;
  // All tries failed: show the existing failure line.
  failed: boolean;
  // Changes for every try; use as the <img> key so the same address is requested again.
  key: string | null;
  onError: () => void;
  onLoad: () => void;
};

export function usePhotoRetry(src: string | null | undefined): PhotoRetry {
  const address = src ?? '';
  const [state, setState] = useState<PhotoRetryState>({src: address, attempt: 0, failures: 0, phase: 'ok'});
  // State is keyed by address: a changed address starts fresh, and its pending
  // retry timer is cleared when the effect below re-runs.
  const current: PhotoRetryState = state.src === address ? state : {src: address, attempt: 0, failures: 0, phase: 'ok'};
  const {phase, failures} = current;
  useEffect(() => {
    if (!address || phase !== 'waiting') return;
    const timer = setTimeout(() => {
      setState((previous) => previous.src === address && previous.phase === 'waiting' && previous.failures === failures
        ? {...previous, attempt: previous.attempt + 1, failures: failures + 1, phase: 'ok'} : previous);
    }, PHOTO_RETRY_DELAYS_MS[failures]);
    return () => clearTimeout(timer);
  }, [address, phase, failures]);
  const onError = useCallback(() => {
    setState((previous) => {
      const base = previous.src === address ? previous : {src: address, attempt: 0, failures: 0, phase: 'ok' as const};
      if (!address || base.phase !== 'ok') return base;
      return base.failures < PHOTO_RETRY_DELAYS_MS.length ? {...base, phase: 'waiting'} : {...base, phase: 'failed'};
    });
  }, [address]);
  const onLoad = useCallback(() => {
    // Keep the attempt that loaded, so the <img> key stays the same and the
    // loaded image is not remounted (and requested again) on success.
    setState((previous) => {
      const base = previous.src === address ? previous : {src: address, attempt: 0, failures: 0, phase: 'ok' as const};
      return base.phase === 'ok' && base.failures === 0 ? base : {...base, phase: 'ok', failures: 0};
    });
  }, [address]);
  return {
    src: address,
    attempt: current.attempt,
    retrying: current.phase === 'waiting',
    failed: current.phase === 'failed',
    key: src ? `${address}#${current.attempt}` : null,
    onError,
    onLoad,
  };
}
