'use client';
import {useEffect, useState} from 'react';
import {Sheet} from '@/components/ui/Sheet';
import {useTranslations} from 'next-intl';
import {requestLocation} from '@/lib/location/capture';
import type {SavedPlace} from '@/lib/places/types';
import {formatNumber} from '@/i18n/format';
import {useLocale} from 'next-intl';
import type {Locale} from '@/i18n/locales';

export default function ChoosePlaceSheet({
  open, postId, currentPlaceId, hasMealLocation, onClose, onPick, onWhereIAmNow, onNameAtPoint,
}: {
  open: boolean;
  postId: string;
  currentPlaceId: string | null;
  hasMealLocation: boolean;
  onClose: () => void;
  onPick: (placeId: string) => void | Promise<void>;
  onWhereIAmNow: (coords: {lat: number; lng: number; accuracy_m: number}) => void;
  onNameAtPoint: () => void;
}) {
  const t = useTranslations('place');
  const locale = useLocale() as Locale;
  const [places, setPlaces] = useState<SavedPlace[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [moving, setMoving] = useState(false);
  const [locating, setLocating] = useState(false);
  const [moveError, setMoveError] = useState(false);

  useEffect(() => {
    if (!open) return;
    let live = true;
    setFailed(false);
    setMoveError(false);
    void fetch('/api/places', {cache: 'no-store'})
      .then(async response => {
        if (!response.ok) throw Error();
        const data = await response.json();
        if (!live) return;
        setPlaces(Array.isArray(data.places) ? data.places : []);
      })
      .catch(() => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [open]);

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
    <Sheet open={open} modal onClose={() => { if (!moving) onClose(); }} label={t('choosePlace')} panelStyle={{paddingTop: 12, paddingBottom: 34}}>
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
        {hasMealLocation && (
          <li>
            <button type="button" disabled={moving} className="flex min-h-tap w-full py-2 text-left text-body text-accent" onClick={onNameAtPoint}>
              {t('nameThisPlace')}
            </button>
          </li>
        )}
      </ul>
    </Sheet>
  );
}