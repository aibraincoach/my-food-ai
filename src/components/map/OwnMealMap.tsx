'use client';
import {useEffect, useState} from 'react';
import Link from 'next/link';
import {useLocale, useTranslations} from 'next-intl';
import MealMap, {type MapMarker} from '@/components/map/MealMap';
import {Sheet} from '@/components/ui/Sheet';
import {useDesktop} from '@/lib/ui/use-desktop';
import {formatDate, formatEnergy} from '@/i18n/format';
import type {Locale} from '@/i18n/locales';
import {displayVenueName} from '@/lib/venues/display';
import {fitPlacesView, MAP_TILE_TIMEOUT_MS, parseOwnMapResponse, partitionMergedPlaceIds, type OwnMapData, type OwnPlace} from '@/lib/map/map';
import ChooseVenueSheet from '@/components/places/ChooseVenueSheet';


type State = {data: OwnMapData | null; loading: boolean; failed: boolean};

/** Map 1: the owner's private map of their own meals. Until #1592 every pin is
 * a grey "Unnamed place" and no save-place action is offered. */
export default function OwnMealMap({zone}: {zone: string}) {
  const t = useTranslations('map');
  const tp = useTranslations('place');
  const locale = useLocale() as Locale;
  const desktop = useDesktop();
  const [state, setState] = useState<State>({data: null, loading: true, failed: false});
  const [reload, setReload] = useState(0);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [clusterIds, setClusterIds] = useState<string[] | null>(null);
  const [tilesFailed, setTilesFailed] = useState(false);
  const [venueFor, setVenueFor] = useState<OwnPlace | null>(null);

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
  const placeTitle = (place: OwnPlace) => place.name?.trim() ? displayVenueName(place.name) : t('unnamedPlace');
  const markers: MapMarker[] = places.map(place => ({
    id: place.id, lat: place.lat, lng: place.lng, count: place.count, kind: place.name?.trim() ? 'named' : 'unnamed',
    label: `${placeTitle(place)} · ${t('mealCount', {count: place.count})}`,
  }));
  const view = fitPlacesView(places);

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
    <h2 className="text-sheet-head">{placeTitle(selected)}</h2>
    <p className="text-detail text-muted">{t('mealCount', {count: selected.count})}</p>
    {!selected.name?.trim() && <>
      <button type="button" className="flex h-11 w-full items-center justify-center rounded-[22px] border border-[#E3E0DA] bg-white text-body" onClick={() => setVenueFor(selected)}>{tp('findTheVenue')}</button>
      <p className="text-meta text-muted">{tp('findTheVenueSetsAll', {count: selected.count})}</p>
    </>}
    {mealList(selected)}
  </div>;

  return <section aria-label={t('title')} className="px-screen-x pb-6 desktop:px-8" data-own-map>
    <p className="pb-2 text-meta text-muted">{t('onlyYouSeeThisMap')}</p>
    {state.loading && !data && <p role="status" className="py-8 text-detail text-muted">{t('loading')}</p>}
    {state.failed && <div className="flex flex-col gap-3 py-6" data-own-map-failed>
      <p role="alert" className="text-detail text-muted">{t('mapLoadFailedList')}</p>
      <button type="button" onClick={retry} className="min-h-tap self-start rounded-field border border-line px-4 text-body">{t('tryAgain')}</button>
      {places.length > 0 && <ul className="flex flex-col">{places.map(place => <li key={place.id} className="flex min-h-tap items-center justify-between border-b border-hairline">
        <span>{placeTitle(place)}</span><span className="text-meta text-muted">{t('mealCount', {count: place.count})}</span>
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
          <span>{placeTitle(place)}</span><span className="text-meta text-muted">{t('mealCount', {count: place.count})}</span>
        </li>)}</ul>
      </div>
      : <div className={desktop ? 'grid grid-cols-[minmax(0,1fr)_340px] gap-4' : ''}>
        <MealMap center={view.center} zoom={view.zoom} minZoom={0} markers={markers}
          selectedId={selectedId}
          onMarker={id => { setClusterIds(null); setSelectedId(id); }}
          onMarkerList={ids => { setSelectedId(null); setClusterIds(ids); }}
          onTilesFailed={() => setTilesFailed(true)}
          tileTimeoutMs={process.env.NEXT_PUBLIC_MAP_CAPTURE === '1' ? 60_000 : MAP_TILE_TIMEOUT_MS}/>
        {desktop && selected && <aside className="rounded-card border border-line bg-white p-4" aria-label={placeTitle(selected)}>{sheet}</aside>}
      </div>)}
    {data && data.noLocation > 0 && <p className="pt-3 text-meta text-muted" data-own-map-no-location>{t('noLocationLine', {count: data.noLocation})}</p>}
    {!desktop && selected && <Sheet open onClose={() => setSelectedId(null)} label={placeTitle(selected)} panelStyle={{paddingBottom: 'calc(96px + env(safe-area-inset-bottom))'}}>{sheet}</Sheet>}
    {clusterIds && <Sheet open onClose={() => setClusterIds(null)} label={t('mergedPlaces')} panelStyle={{paddingBottom: 'calc(96px + env(safe-area-inset-bottom))'}}>
      {(() => {
        const {named, unnamed} = partitionMergedPlaceIds(clusterIds, id => Boolean(places.find(entry => entry.id === id)?.name?.trim()));
        const row = (id: string) => {
          const place = places.find(entry => entry.id === id);
          if (!place) return null;
          const namedPlace = Boolean(place.name?.trim());
          return <li key={id} className="border-b border-hairline" data-merged-place-row data-named={namedPlace ? '1' : '0'}>
            <button type="button" className="flex min-h-tap w-full items-center justify-between gap-3 py-2 text-left" onClick={() => { setClusterIds(null); setSelectedId(id); }}>
              <span className="text-body">{placeTitle(place)}</span>
              <span className="text-meta text-muted">{t('mealCount', {count: place.count})}</span>
            </button>
          </li>;
        };
        return <div className="flex flex-col gap-3">
          {named.length > 0 && <ul className="flex flex-col" data-merged-place-named>{named.map(row)}</ul>}
          {unnamed.length > 0 && <>
            {named.length > 0 && <h3 className="text-meta font-semibold text-muted" data-merged-place-unnamed-heading>{t('unnamedPlace')}</h3>}
            <ul className="flex flex-col" data-merged-place-unnamed>{unnamed.map(row)}</ul>
          </>}
        </div>;
      })()}
    </Sheet>}
    <ChooseVenueSheet
      open={Boolean(venueFor)}
      point={venueFor ? {lat: venueFor.lat, lng: venueFor.lng} : null}
      onClose={() => setVenueFor(null)}
      onPick={async venue => {
        const place = venueFor;
        if (!place || !place.meals[0]) throw Error('area meal missing');
        const response = await fetch(`/api/posts/${place.meals[0].id}/venue`, {
          method: 'POST', headers: {'Content-Type': 'application/json'},
          body: JSON.stringify({action: 'area', area: place.areaId, venue}),
        });
        if (!response.ok) throw Error('area move failed');
        setVenueFor(null);
        setSelectedId(null);
        setState(previous => ({...previous, loading: true, failed: false}));
        setReload(value => value + 1);
      }}
    />
  </section>;
}
