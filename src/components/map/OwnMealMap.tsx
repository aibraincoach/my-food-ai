'use client';
import {useEffect, useState} from 'react';
import Link from 'next/link';
import {useLocale, useTranslations} from 'next-intl';
import dynamic from 'next/dynamic';
import type {MapMarker} from '@/components/map/MealMap';
import {Sheet} from '@/components/ui/Sheet';
import {useDesktop} from '@/lib/ui/use-desktop';
import {formatDate, formatEnergy} from '@/i18n/format';
import type {Locale} from '@/i18n/locales';
import {MAP_DEFAULT_CENTER, MAP_DEFAULT_ZOOM, parseOwnMapResponse, type OwnMapData, type OwnPlace} from '@/lib/map/map';

const MealMap = dynamic(() => import('@/components/map/MealMap'), {ssr: false, loading: () => <div data-map-loading style={{height: 440}} className="flex items-center justify-center rounded-field bg-card" />});

type State = {data: OwnMapData | null; loading: boolean; failed: boolean};

/** Map 1: the owner's private map of their own meals. Until #1592 every pin is
 * a grey "Unnamed place" and no save-place action is offered. */
export default function OwnMealMap({zone}: {zone: string}) {
  const t = useTranslations('map');
  const locale = useLocale() as Locale;
  const desktop = useDesktop();
  const [state, setState] = useState<State>({data: null, loading: true, failed: false});
  const [reload, setReload] = useState(0);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [tilesFailed, setTilesFailed] = useState(false);

  useEffect(() => {
    let live = true;
    const controller = new AbortController();
    fetch('/api/map/mine', {cache: 'no-store', signal: controller.signal})
      .then(async response => {
        if (!response.ok) throw Error();
        const parsed = parseOwnMapResponse(await response.json());
        if (!parsed) throw Error();
        if (live) setState({data: parsed, loading: false, failed: false});
      })
      .catch(() => { if (live) setState(previous => ({...previous, loading: false, failed: true})); });
    return () => { live = false; controller.abort(); };
  }, [reload]);

  const data = state.data;
  const places = data?.places ?? [];
  const selected = places.find(place => place.id === selectedId) ?? null;
  const retry = () => { setTilesFailed(false); setState(previous => ({...previous, loading: true, failed: false})); setReload(value => value + 1); };
  const postAMeal = <Link href="/" onClick={() => window.dispatchEvent(new CustomEvent('open-entry', {detail: {entry: 'camera'}}))}
    className="inline-flex min-h-tap items-center justify-center rounded-field bg-text px-4 font-semibold text-surface">{t('postAMeal')}</Link>;
  const markers: MapMarker[] = places.map(place => ({
    id: place.id, lat: place.lat, lng: place.lng, count: place.count, kind: 'unnamed',
    label: `${t('unnamedPlace')} · ${t('mealCount', {count: place.count})}`,
  }));
  const center: [number, number] = places.length
    ? [places.reduce((sum, place) => sum + place.lat, 0) / places.length, places.reduce((sum, place) => sum + place.lng, 0) / places.length]
    : MAP_DEFAULT_CENTER;

  const mealList = (place: OwnPlace) => <ul className="flex flex-col">
    {place.meals.map(meal => <li key={meal.id} className="border-b border-hairline">
      <Link href={`/?post=${meal.id}`} className="flex min-h-tap items-center gap-3 py-2">
        <span className="min-w-0 flex-1 truncate text-body">{meal.caption.trim() || t('unnamedPlace')}</span>
        <span className="text-meta text-muted">{formatDate(locale, new Date(meal.eatenAt), zone, {month: 'short', day: 'numeric'})}</span>
        <span className="text-meta text-muted">{meal.kcal === null ? '—' : `${formatEnergy(locale, meal.kcal)} kcal`}</span>
      </Link>
    </li>)}
  </ul>;

  const sheet = selected && <div className="flex flex-col gap-3" data-own-map-place>
    <h2 className="text-sheet-head">{t('unnamedPlace')}</h2>
    <p className="text-detail text-muted">{t('mealCount', {count: selected.count})}</p>
    {mealList(selected)}
  </div>;

  return <section aria-label={t('title')} className="px-screen-x pb-6 desktop:px-8" data-own-map>
    <p className="pb-2 text-meta text-muted">{t('onlyYouSeeThisMap')}</p>
    {state.loading && !data && <p role="status" className="py-8 text-detail text-muted">{t('loading')}</p>}
    {state.failed && <div className="flex flex-col gap-3 py-6" data-own-map-failed>
      <p role="alert" className="text-detail text-muted">{t('mapLoadFailedList')}</p>
      <button type="button" onClick={retry} className="min-h-tap self-start rounded-field border border-line px-4 text-body">{t('tryAgain')}</button>
      {places.length > 0 && <ul className="flex flex-col">{places.map(place => <li key={place.id} className="flex min-h-tap items-center justify-between border-b border-hairline">
        <span>{t('unnamedPlace')}</span><span className="text-meta text-muted">{t('mealCount', {count: place.count})}</span>
      </li>)}</ul>}
    </div>}
    {!state.loading && !state.failed && data && places.length === 0 && <div className="flex flex-col items-start gap-3 py-6" data-own-map-empty>
      <h3 className="text-[17px] font-semibold">{t('noPlacesYet')}</h3>
      <p className="text-detail text-muted">{t('noPlacesBody')}</p>
      {postAMeal}
    </div>}
    {!state.failed && data && places.length > 0 && (tilesFailed
      ? <div className="flex flex-col gap-3" data-own-map-tiles-failed>
        <p role="alert" className="text-detail text-muted">{t('mapLoadFailedList')}</p>
        <button type="button" onClick={retry} className="min-h-tap self-start rounded-field border border-line px-4 text-body">{t('tryAgain')}</button>
        <ul className="flex flex-col">{places.map(place => <li key={place.id} className="flex min-h-tap items-center justify-between border-b border-hairline">
          <span>{t('unnamedPlace')}</span><span className="text-meta text-muted">{t('mealCount', {count: place.count})}</span>
        </li>)}</ul>
      </div>
      : <div className={desktop ? 'grid grid-cols-[minmax(0,1fr)_340px] gap-4' : ''}>
        <MealMap center={center} zoom={places.length ? 13 : MAP_DEFAULT_ZOOM} markers={markers}
          selectedId={selectedId} onMarker={setSelectedId} onTilesFailed={() => setTilesFailed(true)}/>
        {desktop && selected && <aside className="rounded-card border border-line bg-white p-4" aria-label={t('unnamedPlace')}>{sheet}</aside>}
      </div>)}
    {data && data.noLocation > 0 && <p className="pt-3 text-meta text-muted" data-own-map-no-location>{t('noLocationLine', {count: data.noLocation})}</p>}
    {!desktop && selected && <Sheet open onClose={() => setSelectedId(null)} label={t('unnamedPlace')}>{sheet}</Sheet>}
  </section>;
}
