'use client';
import {useState, useSyncExternalStore} from 'react';
import {useRouter} from 'next/navigation';
import {useTranslations} from 'next-intl';
import {abortSignals} from '@/lib/cancellation';
import type {MealVisibility} from '@/lib/social/visibility';

const subscribeReady = () => () => {};

/** Owner-only "Show on the map" switch on a meal page. Off by default; it can
 * only be on for an Everyone meal with a saved location. */
export default function MealMapControl({postId, showOnMap, hasLocation, visibility, status}: {
  postId: string; showOnMap: boolean; hasLocation: boolean; visibility: MealVisibility; status: string;
}) {
  const t = useTranslations('map');
  const ready = useSyncExternalStore(subscribeReady, () => true, () => false);
  const router = useRouter();
  const [on, setOn] = useState(showOnMap);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [server, setServer] = useState({showOnMap, visibility});
  if (server.showOnMap !== showOnMap || server.visibility !== visibility) {
    setServer({showOnMap, visibility});
    setOn(showOnMap);
  }
  const reason = status !== 'ready' ? 'wait' : visibility !== 'everyone' ? 'everyone' : !hasLocation ? 'location' : null;
  const toggle = async () => {
    if (busy || reason) return;
    const next = !on;
    setBusy(true); setFailed(false); setOn(next);
    try {
      const response = await fetch(`/api/posts/${postId}/map`, {
        method: 'PATCH', headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({show_on_map: next}), signal: abortSignals.timeout(8000),
      });
      if (!response.ok) throw Error();
      const value = await response.json();
      if (value?.id !== postId || value?.show_on_map !== next) throw Error();
      setOn(next);
      router.refresh();
    } catch {
      setOn(!next);
      setFailed(true);
    } finally { setBusy(false); }
  };
  const reasonText = reason === 'everyone' ? t('showOnMapNeedsEveryone') : reason === 'location' ? t('showOnMapNeedsLocation') : reason === 'wait' ? t('loading') : null;
  return <div className="mx-screen-x border-b border-hairline py-3" data-meal-map-control>
    <div className="flex min-h-tap items-center justify-between gap-3">
      <div className="min-w-0 flex-1">
        <p className="text-[14px] font-semibold">{t('showOnMap')}</p>
        <p className="text-[13px] text-muted">{reasonText ?? t('showOnMapBody')}</p>
      </div>
      <button type="button" role="switch" aria-label={t('showOnMap')} aria-checked={on && !reason}
        disabled={!ready || busy || reason !== null} onClick={() => void toggle()}
        className={`relative h-[26px] w-[44px] shrink-0 rounded-circle disabled:opacity-50 ${on && !reason ? 'bg-accent' : 'bg-ring'}`}>
        <span className="absolute top-[3px] size-5 rounded-circle bg-white" style={{left: on && !reason ? 21 : 3}}/>
      </button>
    </div>
    {failed && <p role="alert" className="pt-1 text-meta text-muted">{t('showOnMapSaveFailed')}</p>}
  </div>;
}
