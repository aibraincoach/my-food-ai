'use client';
import {useEffect, useMemo, useRef, useState} from 'react';
import {useTranslations} from 'next-intl';
import {Sheet} from '@/components/ui/Sheet';
import {Button} from '@/components/ui/Button';
import {Icon} from '@/components/ui/Icon';
import {requestLocation} from '@/lib/location/capture';
import {formatVenueDistance, venueCategoryLabel} from '@/lib/venues/category';
import {displayVenueName} from '@/lib/venues/display';
import type {VenueResult} from '@/lib/venues/types';

export type VenuePoint = {lat: number; lng: number};

const SHEET_PANEL_PADDING = {paddingTop: 12, paddingBottom: 'calc(96px + env(safe-area-inset-bottom))'} as const;

function venueLine(venue: VenueResult, current: boolean, t: ReturnType<typeof useTranslations>) {
  const category = venueCategoryLabel(venue.category, key => (t as unknown as (k: string) => string)(key));
  const distance = formatVenueDistance(venue.distance_m);
  const detail = [category, distance].filter(Boolean).join(' · ');
  const name = displayVenueName(venue.name);
  return <>
    <span className="min-w-0 flex-1">
      <span className="block [overflow-wrap:anywhere] text-[15px] font-semibold text-text">{name}</span>
      {detail && <span className="block text-meta text-muted">{detail}</span>}
    </span>
    {current && <span className="shrink-0 rounded-[12px] bg-text px-[10px] text-[12px] font-semibold leading-6 text-[#FAFAF9]">{t('current')}</span>}
  </>;
}

function ChooseVenueSheetBody({
  currentPlaceId, point, onClose, onPick, onPointChange, onRemove,
}: {
  currentPlaceId: string | null;
  point: VenuePoint | null;
  onClose: () => void;
  onPick: (venue: VenueResult, point: VenuePoint | null) => void | Promise<void>;
  onPointChange?: (point: VenuePoint) => void;
  onRemove?: () => void | Promise<void>;
}) {
  const t = useTranslations('place');
  const [nearby, setNearby] = useState<VenueResult[] | null>(point ? null : []);
  const [nearbyFailed, setNearbyFailed] = useState(false);
  const [nearbyRetry, setNearbyRetry] = useState(0);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<VenueResult[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [searchFailed, setSearchFailed] = useState(false);
  const [searchRetry, setSearchRetry] = useState(0);
  const [locating, setLocating] = useState(false);
  const [locationFailed, setLocationFailed] = useState(false);
  const [moving, setMoving] = useState(false);
  const [moveError, setMoveError] = useState<VenueResult | null>(null);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [removeError, setRemoveError] = useState(false);
  const [activePoint, setActivePoint] = useState<VenuePoint | null>(point);
  const searchSeq = useRef(0);

  useEffect(() => {
    if (!activePoint) return;
    let live = true;
    const controller = new AbortController();
    fetch(`/api/venues/nearby?lat=${encodeURIComponent(activePoint.lat)}&lng=${encodeURIComponent(activePoint.lng)}`, {cache: 'no-store', signal: controller.signal})
      .then(async response => { if (!response.ok) throw Error(); return response.json(); })
      .then(data => { if (live) { setNearby(Array.isArray(data.venues) ? data.venues : []); setNearbyFailed(false); } })
      .catch(() => { if (live) { setNearby([]); setNearbyFailed(true); } });
    return () => { live = false; controller.abort(); };
  }, [activePoint, nearbyRetry]);

  useEffect(() => {
    const needle = query.trim();
    if (!needle || !activePoint) return;
    const seq = ++searchSeq.current;
    let live = true;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const response = await fetch(`/api/venues/search?lat=${encodeURIComponent(activePoint.lat)}&lng=${encodeURIComponent(activePoint.lng)}&q=${encodeURIComponent(needle)}`, {cache: 'no-store', signal: controller.signal});
        if (!response.ok) throw Error();
        const data = await response.json();
        if (live && seq === searchSeq.current) { setResults(Array.isArray(data.venues) ? data.venues : []); setSearchFailed(false); setSearching(false); }
      } catch {
        if (live && seq === searchSeq.current) { setSearchFailed(true); setResults([]); setSearching(false); }
      }
    }, 250);
    return () => { live = false; clearTimeout(timer); controller.abort(); };
  }, [query, activePoint, searchRetry]);

  const onQueryChange = (value: string) => {
    if (confirmRemove) return;
    setQuery(value);
    setSearchFailed(false);
    setMoveError(null);
    if (!value.trim()) { setResults(null); setSearching(false); return; }
    if (!activePoint) { setResults([]); setSearching(false); return; }
    setSearching(true);
    setResults(null);
  };

  const pick = async (venue: VenueResult) => {
    if (moving || confirmRemove || venue.id === currentPlaceId) return;
    setMoving(true); setMoveError(null);
    try {
      await onPick({...venue, name: displayVenueName(venue.name)}, activePoint);
    } catch { setMoveError(venue); }
    finally { setMoving(false); }
  };

  const whereNow = async () => {
    if (locating || moving) return;
    setLocating(true);
    try {
      const fix = await requestLocation();
      if (!fix) { setLocationFailed(true); return; }
      const next = {lat: fix.lat, lng: fix.lng};
      setLocationFailed(false);
      setNearby(null); setNearbyFailed(false);
      if (query.trim()) { setSearching(true); setResults(null); setSearchFailed(false); }
      setActivePoint(next); onPointChange?.(next);
    } finally { setLocating(false); }
  };

  const rows = query.trim() ? (results ?? []) : (nearby ?? []);
  const sortedRows = useMemo(() => {
    if (query.trim()) return rows;
    return [...rows].sort((left, right) => {
      const leftCurrent = left.id === currentPlaceId ? 0 : 1;
      const rightCurrent = right.id === currentPlaceId ? 0 : 1;
      return leftCurrent - rightCurrent;
    });
  }, [rows, query, currentPlaceId]);
  const showNearby = !query.trim();
  const searchingNow = query.trim() && searching;
  const failedNow = showNearby ? nearbyFailed : searchFailed;
  return (
  <>
      <h2 className="text-sheet-head">{t('choosePlace')}</h2>
      <p className="text-detail text-muted">{t('nearbySubtitle')}</p>
      <label className="mt-3 flex items-center gap-2 rounded-field border border-line px-3 focus-within:border-text focus-within:outline focus-within:outline-2 focus-within:outline-text">
        <span className="sr-only">{t('searchByName')}</span>
        <input data-venue-search value={query} onChange={event => onQueryChange(event.target.value)} placeholder={t('searchPlaceholder')} disabled={moving || confirmRemove}
          className="min-h-tap min-w-0 flex-1 bg-transparent text-body outline-none focus:outline-none focus-visible:outline-none" inputMode="search" type="search" />
        {query && <button type="button" disabled={moving || confirmRemove} className="min-h-tap shrink-0 text-detail text-muted disabled:opacity-40" onClick={() => onQueryChange('')}>{t('clearSearch')}</button>}
      </label>
      {showNearby && <button type="button" disabled={moving || locating || confirmRemove} className="mt-1 flex h-[52px] w-full items-center gap-3 border-b border-hairline text-left"
        onClick={() => void whereNow()}>
        <span className="flex size-9 shrink-0 items-center justify-center rounded-circle bg-text text-surface" aria-hidden="true">
          <Icon name="pin" size={18} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-[15px] font-semibold text-text">{locating ? t('findingLocation') : t('whereIAmNow')}</span>
          <span className="block text-[12px] text-muted">{t('whereIAmNowHint')}</span>
        </span>
      </button>}
      <div inert={confirmRemove || undefined} className={confirmRemove ? 'opacity-[0.45]' : undefined}>
      {moveError && <p role="alert" className="text-detail text-muted">{t('couldNotChange')} <button type="button" className="underline" onClick={() => void pick(moveError)}>{t('tryAgain')}</button></p>}
      {moving && <p role="status" className="text-detail text-muted">{t('moving')}</p>}
      {showNearby && !nearby && !nearbyFailed && <p role="status" className="text-detail text-muted">{t('loadingNearby')}</p>}
      {searchingNow && <p role="status" className="text-detail text-muted">{t('searching')}</p>}
      {locationFailed && <p role="alert" className="text-detail text-muted">{t('locationFailed')} <button type="button" className="underline" onClick={() => void whereNow()}>{t('tryAgain')}</button></p>}
      {failedNow && showNearby && <p role="alert" className="text-detail text-muted">{t('loadFailed')} <button type="button" className="underline" onClick={() => { setNearby(null); setNearbyFailed(false); setNearbyRetry(value => value + 1); }}>{t('tryAgain')}</button></p>}
      {failedNow && !showNearby && <p role="alert" className="text-detail text-muted">{t('searchFailed')} <button type="button" className="underline" onClick={() => { setSearchFailed(false); setSearching(true); setSearchRetry(value => value + 1); }}>{t('tryAgain')}</button></p>}
      {showNearby && nearby && nearby.length === 0 && !nearbyFailed && <p className="text-detail text-muted">{t('noNearby')}</p>}
      {!showNearby && results && results.length === 0 && !searchFailed && !searchingNow && <div className="text-detail text-muted">
        <p>{t('noResults', {query: query.trim()})}</p>
        {!activePoint && <p className="mt-1">{t('locationFirstPrompt')}</p>}
        <div className="mt-2 flex flex-wrap gap-4">
          <button type="button" className="min-h-tap text-body underline" onClick={() => onQueryChange('')}>{t('tryAnotherName')}</button>
          {!activePoint && <button type="button" disabled={locating} className="min-h-tap text-body underline" onClick={() => void whereNow()}>{locating ? t('findingLocation') : t('whereIAmNow')}</button>}
        </div>
      </div>}
      <ul className={`flex flex-col ${moving ? 'pointer-events-none opacity-50' : ''}`}>
        {sortedRows.map(venue => {
          const current = venue.id === currentPlaceId;
          return <li key={venue.id}>
            <button type="button" disabled={moving || confirmRemove || current} aria-current={current ? 'true' : undefined}
              className="flex min-h-tap w-full items-center justify-between gap-3 border-b border-hairline py-2 text-left disabled:opacity-100"
              onClick={() => {
                if (moving || confirmRemove || venue.id === currentPlaceId) return;
                void pick(venue);
              }}>
              {venueLine(venue, current, t)}
            </button>
          </li>;
        })}
      </ul>
      {currentPlaceId && onRemove && !confirmRemove && <button type="button" disabled={moving || locating} className="min-h-tap self-start text-[15px] font-semibold text-[#B3261E] underline" onClick={() => { setConfirmRemove(true); setRemoveError(false); }}>{t('removePlace')}</button>}
      </div>
      {confirmRemove && <div className="flex flex-col gap-3 rounded-card border border-line p-3">
        <h3 className="text-body font-semibold text-[#B3261E]">{t('removeTitle')}</h3>
        <p className="text-detail text-[#B3261E]">{t('removeBody')}</p>
        {removeError && <p role="alert" className="text-detail text-muted">{t('couldNotChange')}</p>}
        <div className="flex gap-2">
          <Button variant="secondary" disabled={moving} onClick={() => setConfirmRemove(false)}>{t('cancel')}</Button>
          <Button variant="secondary" className="text-[#B3261E]" disabled={moving} onClick={async () => {
            setMoving(true); setRemoveError(false);
            try { if (onRemove) await onRemove(); } catch { setRemoveError(true); } finally { setMoving(false); }
          }}>{moving ? t('moving') : t('removePlace')}</Button>
        </div>
      </div>}
      <p className="text-meta text-muted">{t('placeDataAttribution')}</p>
      {!confirmRemove && <Button variant="secondary" disabled={moving || locating} onClick={onClose}>{t('cancel')}</Button>}
    </>
  );
}

export default function ChooseVenueSheet({
  open, currentPlaceId = null, point = null, onClose, onPick, onPointChange, onRemove,
}: {
  open: boolean;
  currentPlaceId?: string | null;
  point?: VenuePoint | null;
  onClose: () => void;
  onPick: (venue: VenueResult, point: VenuePoint | null) => void | Promise<void>;
  onPointChange?: (point: VenuePoint) => void;
  onRemove?: () => void | Promise<void>;
}) {
  const t = useTranslations('place');
  return (
    <Sheet open={open} modal onClose={onClose} label={t('choosePlace')} initialFocus="[data-sheet-panel]" panelStyle={SHEET_PANEL_PADDING}>
      {open ? (
        <ChooseVenueSheetBody
          currentPlaceId={currentPlaceId}
          point={point}
          onClose={onClose}
          onPick={onPick}
          onPointChange={onPointChange}
          onRemove={onRemove}
        />
      ) : null}
    </Sheet>
  );
}