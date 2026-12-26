'use client';
import {useCallback, useRef, useState} from 'react';
import {useRouter} from 'next/navigation';
import {useTranslations} from 'next-intl';
import {formatVenueDistance, venueCategoryLabel} from '@/lib/venues/category';
import {displayVenueName} from '@/lib/venues/display';
import {mealVenueFromRow, type MealVenueView} from '@/lib/venues/validation';
import type {VenueResult} from '@/lib/venues/types';
import ChooseVenueSheet from '@/components/places/ChooseVenueSheet';

export default function MealVenueSection({postId, initial, waiting = false}: {postId: string; initial: MealVenueView; /** A place can be chosen once the meal is finished. */ waiting?: boolean}) {
  const t = useTranslations('place');
  const router = useRouter();
  const [view, setView] = useState(initial);
  const [chooseOpen, setChooseOpen] = useState(false);
  const [point, setPoint] = useState<{lat: number; lng: number} | null>(
    initial.lat !== null && initial.lng !== null ? {lat: initial.lat, lng: initial.lng} : null,
  );
  const reReadGeneration = useRef(0);

  const applyVenuePick = useCallback((venue: VenueResult) => {
    setView({
      place_id: venue.id,
      name: displayVenueName(venue.name),
      category: venue.category ?? null,
      address: venue.address ?? null,
      distance_m: venue.distance_m ?? null,
      lat: venue.lat,
      lng: venue.lng,
      has_location: true,
    });
    setPoint({lat: venue.lat, lng: venue.lng});
  }, []);

  const reReadVenue = useCallback(async (): Promise<'ok' | 'failed' | 'stale'> => {
    const generation = ++reReadGeneration.current;
    let next: MealVenueView | null = null;
    try {
      const response = await fetch(`/api/posts/${postId}/venue`, {cache: 'no-store'});
      if (response.ok) next = mealVenueFromRow(await response.json());
    } catch { /* counted as failed below, unless a newer read has started */ }
    if (generation !== reReadGeneration.current) return 'stale';
    if (!next) return 'failed';
    setView(next);
    setPoint(next.lat !== null && next.lng !== null ? {lat: next.lat, lng: next.lng} : null);
    return 'ok';
  }, [postId]);

  const hasVenue = Boolean(view.place_id && view.name?.trim());
  const category = venueCategoryLabel(view.category, key => (t as unknown as (k: string) => string)(key));
  const distance = formatVenueDistance(view.distance_m);
  const detail = [category, distance].filter(Boolean).join(' · ');

  const move = async (venue: VenueResult, fromPoint: {lat: number; lng: number} | null) => {
    const origin = fromPoint ?? point;
    const response = await fetch(`/api/posts/${postId}/venue`, {
      method: 'POST', headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({action: 'move', venue, ...(origin ? {from_lat: origin.lat, from_lng: origin.lng} : {})}),
    });
    if (!response.ok) throw Error('move failed');
    setChooseOpen(false);
    applyVenuePick(venue);
    try { await reReadVenue(); } catch { /* write succeeded */ }
    router.refresh();
  };

  return (
    <section className="border-b border-hairline px-screen-x py-3" data-meal-venue aria-label={t('sectionLabel')}>
      {hasVenue ? <>
        <p className="flex flex-wrap items-baseline gap-x-2 gap-y-1 text-[15px]">
          <span className="shrink-0 font-normal text-muted">{t('placeLabel')}</span>
          <span className="flex min-w-0 flex-1 items-baseline justify-between gap-x-2">
            <span className="min-w-0 font-semibold text-text [overflow-wrap:anywhere]">{displayVenueName(view.name)}</span>
            <button type="button" className="shrink-0 min-h-tap font-semibold text-text underline disabled:opacity-50" disabled={waiting} onClick={() => setChooseOpen(true)}>{t('change')}</button>
          </span>
        </p>
        {detail && <p className="mt-1 text-detail text-muted">{detail}</p>}
      </> : <p className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-1 text-[15px]">
        <span className="min-w-0">
          <span className="font-normal text-muted">{t('placeLabel')}</span>{' '}
          <span className="text-text">{t('noPlace')}</span>
        </span>
        <button type="button" className="shrink-0 min-h-tap font-semibold text-text underline disabled:opacity-40" disabled={waiting} onClick={() => setChooseOpen(true)}>{t('addPlace')}</button>
      </p>}
      <p className="mt-1 text-meta text-muted">{t('onlyYouSee')}</p>
      <ChooseVenueSheet
        open={chooseOpen}
        currentPlaceId={view.place_id}
        point={point}
        onClose={() => setChooseOpen(false)}
        onPick={move}
        onRemove={async () => {
          const response = await fetch(`/api/posts/${postId}/venue`, {
            method: 'POST', headers: {'Content-Type': 'application/json'},
            body: JSON.stringify({action: 'unlink'}),
          });
          if (!response.ok) throw Error('unlink failed');
          setChooseOpen(false);
          const clearNoPlace = () => {
            setView({
              place_id: null, name: null, category: null, address: null, distance_m: null,
              lat: null, lng: null, has_location: false,
            });
            setPoint(null);
          };
          try {
            const result = await reReadVenue();
            if (result === 'failed') clearNoPlace();
          } catch {
            clearNoPlace();
          }
          router.refresh();
        }}
      />
    </section>
  );
}
