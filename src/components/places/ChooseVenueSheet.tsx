'use client';
import {useEffect, useMemo, useRef, useState} from 'react';
import {useLocale, useTranslations} from 'next-intl';
import {Sheet} from '@/components/ui/Sheet';
import {Button} from '@/components/ui/Button';
import {Icon} from '@/components/ui/Icon';
import {requestLocation} from '@/lib/location/capture';
import {formatVenueDistance, venueCategoryLabel} from '@/lib/venues/category';
import {displayVenueName} from '@/lib/venues/display';
import type {VenueResult} from '@/lib/venues/types';

export type VenuePoint = {lat: number; lng: number};

const VENUE_SHEET_PANEL =
  'gap-0 overflow-hidden overflow-y-hidden pb-0 pt-sheet-top desktop:bottom-auto desktop:top-1/2 desktop:left-1/2 desktop:max-h-[min(660px,calc(100dvh-48px))] desktop:w-[440px] desktop:max-w-[440px] desktop:-translate-x-1/2 desktop:-translate-y-1/2 desktop:rounded-[20px] desktop:shadow-[0_12px_40px_rgba(26,25,23,0.2)] desktop:inset-x-auto desktop:[&>:first-child]:hidden !outline-none focus:!outline-none focus-visible:!outline-none';

function venueNameClass(locale: string) {
  const base = 'block text-balance text-[15px] font-semibold text-text [overflow-wrap:anywhere]';
  return locale === 'ja' ? `${base} [word-break:auto-phrase]` : base;
}

function venueLine(venue: VenueResult, current: boolean, t: ReturnType<typeof useTranslations>, locale: string) {
  const category = venueCategoryLabel(venue.category, key => (t as unknown as (k: string) => string)(key));
  const distance = formatVenueDistance(venue.distance_m);
  const detail = [category, distance].filter(Boolean).join(' · ');
  const name = displayVenueName(venue.name);
  return <>
    <span className="min-w-0 flex-1">
      <span className={venueNameClass(locale)}>{name}</span>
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
  const locale = useLocale();
  const t = useTranslations('place');
  const tClose = useTranslations('postMenu');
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
  const searchingActive = Boolean(query.trim());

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
  const subtitle = searchingActive ? t('onlyYouSeeThem') : t('nearbySubtitle');

  const footer = confirmRemove ? (
    <div className="shrink-0 pb-[calc(20px+env(safe-area-inset-bottom))]">
      <div className="flex flex-col gap-3 rounded-card border border-line p-3">
        <h3 className="text-body font-semibold text-text">{t('removeTitle')}</h3>
        <p className="text-[14px] text-muted">{t('removeBody')}</p>
        {removeError && <p role="alert" className="text-detail text-muted">{t('couldNotChange')}</p>}
        <div className="grid grid-cols-2 gap-2">
          <Button variant="secondary" disabled={moving} className="min-h-field-h min-w-0 w-full truncate px-2" onClick={() => setConfirmRemove(false)}>{t('cancel')}</Button>
          <button type="button" disabled={moving} className="min-h-field-h min-w-0 w-full truncate rounded-field bg-[#B02A2D] px-2 text-[15px] font-semibold text-white disabled:opacity-50" onClick={async () => {
            setMoving(true); setRemoveError(false);
            try { if (onRemove) await onRemove(); } catch { setRemoveError(true); } finally { setMoving(false); }
          }}>{moving ? t('moving') : t('removePlace')}</button>
        </div>
      </div>
    </div>
  ) : (
    <footer className="flex shrink-0 flex-col gap-2.5 border-t border-hairline pt-2.5 pb-[calc(20px+env(safe-area-inset-bottom))]">
      {currentPlaceId && onRemove && (
        <button type="button" disabled={moving || locating} className="min-h-field-h shrink-0 self-start text-[15px] font-semibold text-[#B3261E] underline" onClick={() => { setConfirmRemove(true); setRemoveError(false); }}>{t('removePlace')}</button>
      )}
      <p className="text-meta text-muted">{t('placeDataAttribution')}</p>
      <Button variant="secondary" disabled={moving || locating} className="min-h-field-h w-full shrink-0" onClick={onClose}>{t('cancel')}</Button>
    </footer>
  );

  const searchOpen = Boolean(query.trim());

  return (
    <div data-venue-sheet="" className={searchOpen ? 'flex min-h-[min(68dvh,580px)] flex-1 flex-col' : 'flex min-h-0 flex-1 flex-col'}>
      <div className="shrink-0">
        <div className="flex min-h-tap items-center justify-between gap-3">
          <h2 className="text-sheet-head">{t('choosePlace')}</h2>
          <button type="button" disabled={moving || locating} aria-label={tClose('closeSheet', {label: t('choosePlace')})} className="flex size-tap shrink-0 items-center justify-center rounded-[22px] text-muted focus-visible:outline focus-visible:outline-2 focus-visible:outline-text disabled:opacity-40" onClick={onClose}>
            <Icon name="close" size={22}/>
          </button>
        </div>
        <label className="mt-3 flex items-center gap-2 rounded-field border border-line px-3 focus-within:border-text focus-within:outline focus-within:outline-2 focus-within:outline-text">
          <span className="sr-only">{t('searchByName')}</span>
          <input data-venue-search value={query} onChange={event => onQueryChange(event.target.value)} placeholder={t('searchPlaceholder')} disabled={moving || confirmRemove}
            className="min-h-tap min-w-0 flex-1 bg-transparent text-body outline-none focus:outline-none focus-visible:outline-none" inputMode="search" type="search" />
          {query && <button type="button" disabled={moving || confirmRemove} className="min-h-tap shrink-0 text-detail text-muted disabled:opacity-40" onClick={() => onQueryChange('')}>{t('clearSearch')}</button>}
        </label>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        <p className="text-detail text-muted">{subtitle}</p>
        {showNearby && (
          <button type="button" disabled={moving || locating || confirmRemove} className="mt-1 flex min-h-[52px] w-full items-center gap-3 border-b border-hairline text-left"
            onClick={() => void whereNow()}>
            <Icon name="pin" size={22} className="shrink-0 text-text" aria-hidden />
            <span className="min-w-0 flex-1 pb-2 leading-none">
              <span className="block text-[15px] font-semibold leading-[18px] text-text">{locating ? t('findingLocation') : t('whereIAmNow')}</span>
              <span className="block text-[12px] leading-[14px] text-muted">{t('whereIAmNowHint')}</span>
            </span>
          </button>
        )}
        <div inert={confirmRemove || undefined} className={confirmRemove ? 'opacity-[0.45]' : undefined}>
          {moveError && <p role="alert" className="text-detail text-muted">{t('couldNotChange')} <button type="button" className="underline" onClick={() => void pick(moveError)}>{t('tryAgain')}</button></p>}
          {moving && <p role="status" className="text-detail text-muted">{t('moving')}</p>}
          {showNearby && !nearby && !nearbyFailed && <p role="status" className="text-detail text-muted">{t('loadingNearby')}</p>}
          {searchingNow && <p role="status" className="text-detail text-muted">{t('searching')}</p>}
          {locationFailed && <p role="alert" className="text-detail text-muted">{t('locationFailed')} <button type="button" className="underline" onClick={() => void whereNow()}>{t('tryAgain')}</button></p>}
          {failedNow && showNearby && <p role="alert" className="text-detail text-muted">{t('loadFailed')} <button type="button" className="underline" onClick={() => { setNearby(null); setNearbyFailed(false); setNearbyRetry(value => value + 1); }}>{t('tryAgain')}</button></p>}
          {failedNow && !showNearby && <p role="alert" className="text-detail text-muted">{t('searchFailed')} <button type="button" className="underline" onClick={() => { setSearchFailed(false); setSearching(true); setSearchRetry(value => value + 1); }}>{t('tryAgain')}</button></p>}
          {showNearby && nearby && nearby.length === 0 && !nearbyFailed && <p className="text-detail text-muted">{t('noNearby')}</p>}
          {!showNearby && results && results.length === 0 && !searchFailed && !searchingNow && (
            <div className="text-[14px] text-text">
              <p>{t('noResults', {query: query.trim()})}</p>
              {!activePoint && <p className="mt-1 text-detail text-muted">{t('locationFirstPrompt')}</p>}
              <div className="mt-2 flex flex-wrap gap-4">
                <button type="button" className="min-h-field-h shrink-0 text-body text-text underline" onClick={() => onQueryChange('')}>{t('tryAnotherName')}</button>
                {!activePoint && <button type="button" disabled={locating} className="min-h-field-h shrink-0 text-body underline" onClick={() => void whereNow()}>{locating ? t('findingLocation') : t('whereIAmNow')}</button>}
              </div>
            </div>
          )}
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
                  {venueLine(venue, current, t, locale)}
                </button>
              </li>;
            })}
          </ul>
        </div>
      </div>
      {footer}
    </div>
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
    <Sheet open={open} modal onClose={onClose} label={t('choosePlace')} hideClose initialFocus="[data-sheet-panel]" panelClassName={VENUE_SHEET_PANEL} panelStyle={{paddingBottom: 0, overscrollBehavior: 'contain', outline: 'none', overflow: 'hidden'}}>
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