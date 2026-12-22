'use client';
import {useEffect, useState} from 'react';
import {Sheet} from '@/components/ui/Sheet';
import {Button} from '@/components/ui/Button';
import {useTranslations} from 'next-intl';
import {requestLocation} from '@/lib/location/capture';
import type {SavedPlace} from '@/lib/places/types';
import {formatNumber} from '@/i18n/format';
import {useLocale} from 'next-intl';
import type {Locale} from '@/i18n/locales';

function ChoosePlaceSheetBody({
  currentPlaceId, onClose, onPick, onWhereIAmNow, moving, setMoving,
}: {
  currentPlaceId: string | null;
  onClose: () => void;
  onPick: (placeId: string) => void | Promise<void>;
  onWhereIAmNow: (coords: {lat: number; lng: number; accuracy_m: number}) => void;
  moving: boolean;
  setMoving: (v: boolean) => void;
}) {
  const t = useTranslations('place');
  const locale = useLocale() as Locale;
  const [places, setPlaces] = useState<SavedPlace[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [locating, setLocating] = useState(false);
  const [moveError, setMoveError] = useState(false);

  useEffect(() => {
    let live = true;
    void fetch('/api/places', {cache: 'no-store'})
      .then(async response => {
        if (!response.ok) throw Error();
        const data = await response.json();
        if (!live) return;
        setPlaces(Array.isArray(data.places) ? data.places : []);
      })
      .catch(() => { if (live) setFailed(true); });
    return () => { live = false; };
  }, []);

  const pick = async (placeId: string) => {
    if (moving) return;
    setMoving(true); setMoveError(false);
    try {
      await onPick(placeId);
    } catch {
      setMoveError(true);
    } finally {
      setMoving(false);
    }
  };

  const whereNow = async () => {
    if (locating || moving) return;
    setLocating(true);
    try {
      const fix = await requestLocation();
      if (!fix) { setMoveError(true); return; }
      onWhereIAmNow(fix);
    } finally {
      setLocating(false);
    }
  };

  return (
    <>
      <h2 className="text-sheet-head">{t('choosePlace')}</h2>
      {failed && <p role="alert" className="text-detail text-muted">{t('loadFailed')}</p>}
      {moveError && <p role="alert" className="text-detail text-muted">{t('couldNotChange')} <button type="button" className="underline" onClick={() => setMoveError(false)}>{t('tryAgain')}</button></p>}
      {moving && <p role="status" className="text-detail text-muted">{t('moving')}</p>}
      {places && places.length === 0 && <p className="text-detail text-muted">{t('noSavedPlaces')}</p>}
      <ul className={`flex flex-col ${moving ? 'pointer-events-none opacity-50' : ''}`}>
        {places?.map(place => (
          <li key={place.id}>
            <button type="button" disabled={moving} className="flex min-h-tap w-full items-center justify-between gap-3 border-b border-hairline py-2 text-left text-body"
              onClick={() => void pick(place.id)}>
              <span className="min-w-0 [overflow-wrap:anywhere]">{place.name}{place.id === currentPlaceId ? ` · ${t('current')}` : ''}</span>
              <span className="shrink-0 text-meta text-muted">{t('mealCount', {count: formatNumber(locale, place.meal_count, {useGrouping: false})})}</span>
            </button>
          </li>
        ))}
        <li>
          <button type="button" disabled={moving || locating} className="flex min-h-tap w-full items-center border-b border-hairline py-2 text-left text-body"
            onClick={() => void whereNow()}>
            {locating ? t('findingLocation') : t('whereIAmNow')}
          </button>
        </li>
      </ul>
      <Button variant="secondary" disabled={moving || locating} onClick={onClose}>{t('cancel')}</Button>
    </>
  );
}

export default function ChoosePlaceSheet({
  open, currentPlaceId, onClose, onPick, onWhereIAmNow,
}: {
  open: boolean;
  currentPlaceId: string | null;
  onClose: () => void;
  onPick: (placeId: string) => void | Promise<void>;
  onWhereIAmNow: (coords: {lat: number; lng: number; accuracy_m: number}) => void;
}) {
  const t = useTranslations('place');
  const [moving, setMoving] = useState(false);

  return (
    <Sheet open={open} modal onClose={() => { if (!moving) onClose(); }} label={t('choosePlace')} panelStyle={{paddingTop: 12, paddingBottom: 34}}>
      {open ? (
        <ChoosePlaceSheetBody
          currentPlaceId={currentPlaceId}
          onClose={onClose}
          onPick={onPick}
          onWhereIAmNow={onWhereIAmNow}
          moving={moving}
          setMoving={setMoving}
        />
      ) : null}
    </Sheet>
  );
}