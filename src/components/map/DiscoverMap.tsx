'use client';
import {useEffect, useState} from 'react';
import Link from 'next/link';
import {useLocale, useTranslations} from 'next-intl';
import dynamic from 'next/dynamic';
import type {MapMarker} from '@/components/map/MealMap';
import {Sheet} from '@/components/ui/Sheet';
import {useDesktop} from '@/lib/ui/use-desktop';
import {formatDate} from '@/i18n/format';
import {sumNutrition, formatTotalEnergy} from '@/lib/nutrition/totals';
import {requestLocation} from '@/lib/location/capture';
import type {Locale} from '@/i18n/locales';
import {
  boundsQuery, MAP_AREA_MAX_ZOOM, MAP_DEFAULT_CENTER, MAP_DEFAULT_ZOOM,
  parseAreaMapResponse, viewportBounds, type AreaMapData, type AreaMeal, type MapBounds,
} from '@/lib/map/map';

const MealMap = dynamic(() => import('@/components/map/MealMap'), {ssr: false, loading: () => <div data-map-loading style={{height: 440}} className="flex items-center justify-center rounded-field bg-card" />});

const VIEW_WIDTH = 640;
const VIEW_HEIGHT = 440;

type State = {data: AreaMapData | null; loading: boolean; failed: boolean};

/** Map 2: public meals in areas of about 500 m on Discover. Anyone who can see
 * public meals can open it; no response carries a meal's exact coordinates. */
export default function DiscoverMap({signedIn}: {signedIn: boolean}) {
  const t = useTranslations('map');
  const tn = useTranslations('nutrition');
  const locale = useLocale() as Locale;
  const desktop = useDesktop();
  const [center, setCenter] = useState<[number, number]>(MAP_DEFAULT_CENTER);
  const [zoom, setZoom] = useState(MAP_DEFAULT_ZOOM);
  const [bounds, setBounds] = useState<MapBounds>(() => viewportBounds(MAP_DEFAULT_CENTER, MAP_DEFAULT_ZOOM, VIEW_WIDTH, VIEW_HEIGHT));
  const [state, setState] = useState<State>({data: null, loading: true, failed: false});
  const [reload, setReload] = useState(0);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [locationOff, setLocationOff] = useState(false);
  const [tilesFailed, setTilesFailed] = useState(false);

  useEffect(() => {
    let live = true;
    void requestLocation().then(fix => {
      if (!live) return;
      if (fix) { setCenter([fix.lat, fix.lng]); setZoom(13); }
      else setLocationOff(true);
    });
    return () => { live = false; };
  }, []);

  useEffect(() => {
    let live = true;
    const controller = new AbortController();
    fetch(`/api/map/areas?bbox=${boundsQuery(bounds)}`, {cache: 'no-store', signal: controller.signal})
      .then(async response => {
        if (!response.ok) throw Error();
        const parsed = parseAreaMapResponse(await response.json());
        if (!parsed) throw Error();
        if (live) setState({data: parsed, loading: false, failed: false});
      })
      .catch(() => { if (live) setState(previous => ({...previous, loading: false, failed: true})); });
    return () => { live = false; controller.abort(); };
  }, [bounds, reload]);

  const data = state.data;
  const areas = data?.areas ?? [];
  const selected = areas.find(area => area.id === selectedId) ?? null;
  const retry = () => { setTilesFailed(false); setState(previous => ({...previous, loading: true, failed: false})); setReload(value => value + 1); };
  const changeBounds = (next: MapBounds) => {
    if (next.minLat === bounds.minLat && next.minLng === bounds.minLng && next.maxLat === bounds.maxLat && next.maxLng === bounds.maxLng) return;
    setBounds(next);
    setState(previous => ({...previous, loading: true, failed: false}));
  };
  const markers: MapMarker[] = areas.map(area => ({
    id: area.id, lat: area.lat, lng: area.lng, count: area.count, kind: 'area',
    label: `${t('areaOf500')} · ${t('mealCount', {count: area.count})}`,
  }));
  const postAMeal = <Link href="/" onClick={() => window.dispatchEvent(new CustomEvent('open-entry', {detail: {entry: 'camera'}}))}
    className="inline-flex min-h-tap items-center justify-center rounded-field bg-text px-4 font-semibold text-surface">{t('postAMeal')}</Link>;

  const mealList = (meals: AreaMeal[]) => <ul className="flex flex-col">
    {meals.map(meal => <li key={meal.id} className="border-b border-hairline">
      <Link href={`/social/${meal.id}`} className="flex min-h-tap items-center gap-3 py-2">
        <span className="min-w-0 flex-1">
          <span className="block truncate text-body">{meal.caption.trim() || t('openMeal')}</span>
          <span className="block text-meta text-muted">@{meal.handle} · {formatDate(locale, new Date(meal.eaten_at), 'UTC', {month: 'short', day: 'numeric'})}</span>
        </span>
        <span className="text-meta text-muted">{formatTotalEnergy(sumNutrition(meal.items as Parameters<typeof sumNutrition>[0]), tn, locale)} kcal</span>
      </Link>
    </li>)}
  </ul>;

  const areaPanel = selectedId ? <div className="flex flex-col gap-3" data-discover-map-area>
    <h2 className="text-sheet-head">{t('areaOf500')}</h2>
    {selected ? <>
      <p className="text-detail text-muted">{t('mealCount', {count: selected.count})}</p>
      {mealList(selected.meals)}
    </> : <p className="text-detail text-muted" data-discover-map-empty-area>{t('areaEmpty')}</p>}
  </div> : null;

  const failed = state.failed || tilesFailed;
  const showEmpty = !state.loading && !failed && data && areas.length === 0;

  return <section aria-label={t('title')} className="px-5 pb-6 desktop:px-8" data-discover-map>
    <p className="pb-1 pt-2 text-[13px] text-muted">{t('areaIntro')}</p>
    <p className="pb-3 text-[13px] text-muted">{t('areaTwoPeople')}</p>
    {locationOff && <p role="status" className="pb-3 text-meta text-muted" data-discover-map-location-off>{t('locationOff')}</p>}
    {state.loading && !data && <p role="status" className="py-8 text-detail text-muted">{t('loading')}</p>}
    {failed && <div className="flex flex-col items-start gap-3 py-6" data-discover-map-failed>
      <p role="alert" className="text-detail text-muted">{t('mapLoadFailed')}</p>
      <button type="button" onClick={retry} className="min-h-tap rounded-field border border-line px-4 text-body">{t('tryAgain')}</button>
    </div>}
    {showEmpty && <div className="flex flex-col items-start gap-3 py-6" data-discover-map-empty>
      <h3 className="text-[17px] font-semibold">{t('noAreasYet')}</h3>
      <p className="text-detail text-muted">{t('noAreasBody')}</p>
    </div>}
    {!failed && !(state.loading && !data) && data && <div className={desktop ? 'grid grid-cols-[minmax(0,1fr)_340px] gap-4' : ''}>
      <MealMap center={center} zoom={zoom} minZoom={MAP_DEFAULT_ZOOM} maxZoom={MAP_AREA_MAX_ZOOM}
        markers={markers} selectedId={selectedId} onMarker={setSelectedId}
        onBoundsChange={changeBounds} onTilesFailed={() => setTilesFailed(true)}/>
      {desktop && areaPanel && <aside className="rounded-card border border-line bg-white p-4" aria-label={t('areaOf500')}>{areaPanel}</aside>}
    </div>}
    {!desktop && selectedId && <Sheet open onClose={() => setSelectedId(null)} label={t('areaOf500')}>{areaPanel}</Sheet>}
    {data && signedIn && !data.viewerHasLocation && <div className="mt-4 flex flex-col items-start gap-3 rounded-card border border-line bg-white p-4" data-discover-map-not-on-map>
      <h3 className="text-[15px] font-semibold">{t('yourMealsNotOnMap')}</h3>
      <p className="text-detail text-muted">{t('yourMealsNotOnMapBody')}</p>
      {postAMeal}
    </div>}
  </section>;
}
