'use client';
import {useEffect, useRef, useState, type MouseEvent} from 'react';
import {useTranslations} from 'next-intl';
import type {Map as MapLibreMap, StyleSpecification} from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import {
  clampZoom, MAP_ATTRIBUTION_URL, MAP_BASEMAP_DETAIL_URL, MAP_BASEMAP_WORLD_URL, MAP_GLYPHS_URL,
  MAP_MAX_ZOOM, MAP_MIN_ZOOM, MAP_PROTOMAPS_URL, MAP_SPRITE_URL, MAP_TILE_TIMEOUT_MS,
  mergeMarkersForScreen, mergedPinSelected, mergedPinTapAction,
  type MapBounds,
} from '@/lib/map/map';

export type MapMarker = {
  id: string;
  lat: number;
  lng: number;
  count: number;
  kind: 'named' | 'unnamed' | 'area';
  label: string;
};

type Props = {
  center: [number, number];
  zoom: number;
  minZoom?: number;
  maxZoom?: number;
  markers: MapMarker[];
  selectedId?: string | null;
  onMarker?: (id: string) => void;
  onMarkerList?: (ids: string[]) => void;
  onBoundsChange?: (bounds: MapBounds) => void;
  onZoomLimit?: () => void;
  onTilesFailed?: () => void;
  tileTimeoutMs?: number;
  className?: string;
};

const VIEW_HEIGHT = 440;
const DETAIL_MIN_ZOOM = 7;
const LANG = 'en';

// The renderer (MapLibre GL JS), the pmtiles reader and the Protomaps style are
// served from our own /map/vendor/ files and loaded only when a map is opened.
type MapEngine = {maplibregl: typeof import('maplibre-gl'); basemaps: typeof import('@protomaps/basemaps')};
let engine: Promise<MapEngine> | null = null;
function loadEngine(): Promise<MapEngine> {
  if (engine) return engine;
  engine = new Promise<MapEngine>((resolve, reject) => {
    if (typeof window === 'undefined') { reject(Error('map engine needs a browser')); return; }
    const globals = window as unknown as {__mfaMaplibre?: MapEngine['maplibregl']; __mfaBasemaps?: MapEngine['basemaps']; pmtiles?: {Protocol: new () => {tile: unknown}}};
    const finish = () => {
      const maplibregl = globals.__mfaMaplibre, basemaps = globals.__mfaBasemaps, pmtiles = globals.pmtiles;
      document.documentElement.setAttribute('data-map-vendor-state', `${!!maplibregl},${!!basemaps},${!!pmtiles}`);
      if (!maplibregl || !basemaps || !pmtiles) return false;
      try {
        maplibregl.addProtocol('pmtiles', new pmtiles.Protocol().tile as never);
        document.documentElement.setAttribute('data-map-vendor', 'ready');
        resolve({maplibregl, basemaps});
        return true;
      } catch (error) { document.documentElement.setAttribute('data-map-vendor', 'error'); reject(error); return true; }
    };
    if (finish()) return;
    const moduleScript = document.createElement('script');
    moduleScript.type = 'module';
    moduleScript.src = '/map/vendor/load.mjs';
    const classicScript = document.createElement('script');
    classicScript.src = '/map/vendor/pmtiles.js';
    const onError = () => { document.documentElement.setAttribute('data-map-vendor', 'load-error'); engine = null; reject(Error('map vendor failed to load')); };
    moduleScript.onerror = onError; classicScript.onerror = onError;
    const check = () => { if (finish()) { window.removeEventListener('mfa-map-vendor', check); classicScript.removeEventListener('load', check); } };
    window.addEventListener('mfa-map-vendor', check);
    classicScript.addEventListener('load', check);
    document.documentElement.setAttribute('data-map-vendor', 'loading');
    document.head.append(classicScript, moduleScript);
  }).catch(error => { engine = null; throw error; });
  return engine;
}

/** One map component for both maps. The basemap comes from our own two
 * PMTiles files through one same-origin byte-range address; no outside map
 * host is contacted for tiles, fonts or icons. */
export default function MealMap({
  center, zoom, minZoom = MAP_MIN_ZOOM, maxZoom = MAP_MAX_ZOOM, markers, selectedId,
  onMarker, onMarkerList, onBoundsChange, onZoomLimit, onTilesFailed, tileTimeoutMs = MAP_TILE_TIMEOUT_MS, className = '',
}: Props) {
  const t = useTranslations('map');
  const container = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);
  const [limitHit, setLimitHit] = useState(false);
  const [positions, setPositions] = useState<Record<string, {x: number; y: number}>>({});

  const propsRef = useRef({center, zoom, minZoom, maxZoom, markers, tileTimeoutMs});
  const callbacks = useRef({onBoundsChange, onZoomLimit, onTilesFailed, onMarker, onMarkerList});
  const loadedRef = useRef(false);
  const failedRef = useRef(false);
  useEffect(() => {
    propsRef.current = {center, zoom, minZoom, maxZoom, markers, tileTimeoutMs};
    callbacks.current = {onBoundsChange, onZoomLimit, onTilesFailed, onMarker, onMarkerList};
  });

  const projectMarkers = (map: MapLibreMap) => {
    const next: Record<string, {x: number; y: number}> = {};
    for (const marker of propsRef.current.markers) {
      const point = map.project([marker.lng, marker.lat]);
      next[marker.id] = {x: point.x, y: point.y};
    }
    setPositions(next);
  };

  useEffect(() => {
    let cancelled = false;
    const element = container.current;
    if (!element) return;
    const initial = propsRef.current;
    const timeout = setTimeout(() => {
      if (!cancelled && !loadedRef.current) {
        failedRef.current = true;
        setFailed(true);
        callbacks.current.onTilesFailed?.();
      }
    }, initial.tileTimeoutMs);
    const fail = () => {
      if (cancelled || failedRef.current) return;
      failedRef.current = true;
      setFailed(true);
      callbacks.current.onTilesFailed?.();
    };
    (async () => {
      try {
        const {maplibregl, basemaps} = await loadEngine();
        if (cancelled) return;
        // The engine loads asynchronously; a center/zoom set by the parent
        // while it was loading (for example the viewer's location fix on
        // Discover) must be the view the map opens at, not the mount-time one.
        const current = propsRef.current;
        // The world file (z0-6) is the fallback anywhere the detail file has no
        // tile: its layers are overzoomed. The detail set drops its opaque
        // background layer (minzoom 7) so it cannot paint over the world
        // basemap where detail tiles are absent (#1261).
        const layersFor = (source: 'world' | 'detail') => basemaps.layers(source, basemaps.LIGHT, {lang: LANG})
          .filter(layer => !(source === 'detail' && layer.type === 'background'))
          .map(layer => ({
            ...layer,
            id: `${source}-${layer.id}`,
            ...(source === 'detail' ? {minzoom: Math.max(Number((layer as {minzoom?: number}).minzoom ?? 0), DETAIL_MIN_ZOOM)} : {}),
          }));
        const origin = window.location.origin;
        const style = {
          version: 8,
          glyphs: `${origin}${MAP_GLYPHS_URL}`,
          sprite: `${origin}${MAP_SPRITE_URL}`,
          sources: {
            world: {type: 'vector', url: `pmtiles://${MAP_BASEMAP_WORLD_URL}`},
            detail: {type: 'vector', url: `pmtiles://${MAP_BASEMAP_DETAIL_URL}`},
          },
          layers: [...layersFor('world'), ...layersFor('detail')],
        } as unknown as StyleSpecification;
        const map = new maplibregl.Map({
          container: element,
          style,
          center: [current.center[1], current.center[0]],
          zoom: clampZoom(current.zoom, current.minZoom, current.maxZoom),
          minZoom: current.minZoom,
          maxZoom: current.maxZoom,
          attributionControl: false,
          // The frame-capture build sets NEXT_PUBLIC_MAP_CAPTURE=1 so the proof can read the painted canvas; production keeps the default false.
          canvasContextAttributes: {preserveDrawingBuffer: process.env.NEXT_PUBLIC_MAP_CAPTURE === '1'},
          dragRotate: false,
          pitchWithRotate: false,
          touchPitch: false,
        });
        mapRef.current = map;
        const reportBounds = () => {
          const bounds = map.getBounds();
          callbacks.current.onBoundsChange?.({
            minLat: Math.max(-90, bounds.getSouth()), minLng: Math.max(-180, bounds.getWest()),
            maxLat: Math.min(90, bounds.getNorth()), maxLng: Math.min(180, bounds.getEast()),
          });
        };
        map.on('load', () => {
          if (cancelled) return;
          loadedRef.current = true;
          clearTimeout(timeout);
          setLoaded(true);
          element.setAttribute('data-map-view', JSON.stringify({z: map.getZoom(), c: map.getCenter()}));
          projectMarkers(map);
          // The first view can already sit on the viewer's location; tell the
          // parent its bounds so it loads the areas for that view.
          reportBounds();
        });
        map.on('error', event => {
          const error = (event as {error?: {name?: string; message?: string}}).error;
          if (error?.name === 'AbortError') return;
          document.documentElement.setAttribute('data-map-error', String(error?.message ?? 'map error').slice(0, 300));
          fail();
        });
        map.on('moveend', reportBounds);
        map.on('move', () => projectMarkers(map));
        map.on('zoom', () => {
          // Clear the banner when the zoom drops below the cap (wheel/pinch), not only on the minus button.
          setLimitHit(map.getZoom() >= propsRef.current.maxZoom - 0.001);
          projectMarkers(map);
        });
        map.on('resize', () => projectMarkers(map));
      } catch (error) {
        document.documentElement.setAttribute('data-map-error', String((error as Error)?.message ?? error).slice(0, 300));
        fail();
      }
    })();
    return () => {
      cancelled = true;
      clearTimeout(timeout);
      mapRef.current?.remove();
      mapRef.current = null;
    };
    // Mount once; prop changes are applied below.
  }, []);

  // A new center or zoom from the parent (for example the viewer's location).
  const centerKey = `${center[0]},${center[1]},${zoom}`;
  const lastCenter = useRef(centerKey);
  useEffect(() => {
    if (lastCenter.current === centerKey) return;
    lastCenter.current = centerKey;
    const map = mapRef.current;
    if (!map) return;
    map.jumpTo({center: [center[1], center[0]], zoom: clampZoom(zoom, minZoom, maxZoom)});
  }, [centerKey, center, zoom, minZoom, maxZoom]);

  // Re-project markers when the list changes (Discover loads areas after the map opens).
  const markersKey = markers.map(marker => `${marker.id}:${marker.lat}:${marker.lng}`).join('|');
  useEffect(() => {
    if (mapRef.current && loadedRef.current) projectMarkers(mapRef.current);
  }, [markersKey]);

  const zoomBy = (step: number) => {
    const map = mapRef.current;
    if (!map) return;
    const current = map.getZoom();
    if (step > 0 && current >= maxZoom - 0.001) { setLimitHit(true); onZoomLimit?.(); return; }
    const next = clampZoom(Math.round(current) + step, minZoom, maxZoom);
    if (step > 0 && Math.round(current) + step > maxZoom) setLimitHit(true);
    else setLimitHit(false);
    map.jumpTo({zoom: next});
  };

  return <div className={`relative overflow-hidden rounded-field bg-card ${className}`} style={{height: VIEW_HEIGHT}}>
    <div ref={container} data-meal-map className="absolute inset-0" style={{height: VIEW_HEIGHT}} />
    {!loaded && !failed && <p role="status" className="absolute left-2 top-2 z-10 rounded-chip bg-surface/90 px-2 py-1 text-meta text-muted">{t('loading')}</p>}
    {failed && <div data-map-tiles-failed className="absolute inset-0 flex items-center justify-center bg-card p-4" />}
    {!failed && mergeMarkersForScreen(markers, positions).map(marker => {
      const clusterPoints = marker.memberIds.map(id => positions[id]).filter((point): point is {x: number; y: number} => Boolean(point));
      const position = clusterPoints.length
        ? {x: clusterPoints.reduce((sum, point) => sum + point.x, 0) / clusterPoints.length, y: clusterPoints.reduce((sum, point) => sum + point.y, 0) / clusterPoints.length}
        : positions[marker.memberIds[0]];
      if (!position) return null;
      const selected = mergedPinSelected(selectedId, marker);
      const unnamed = marker.kind === 'unnamed';
      const area = marker.kind === 'area';
      const handlePress = (event: MouseEvent) => {
        event.stopPropagation();
        const map = mapRef.current;
        const coords = Object.fromEntries(markers.map(item => [item.id, {lat: item.lat, lng: item.lng}]));
        const action = mergedPinTapAction(marker.memberIds, map?.getZoom() ?? zoom, maxZoom, coords);
        if (action === 'select') callbacks.current.onMarker?.(marker.memberIds[0]!);
        else if (action === 'list') callbacks.current.onMarkerList?.(marker.memberIds);
        else if (map) {
          const next = clampZoom(Math.round(map.getZoom()) + 2, minZoom, maxZoom);
          map.easeTo({center: [marker.lng, marker.lat], zoom: next, duration: 250});
        }
      };
      return <button key={marker.id} type="button" data-map-marker={marker.memberIds.join('+')} data-kind={marker.kind}
        aria-label={marker.label} aria-pressed={selected}
        onClick={handlePress}
        className={`absolute z-10 flex size-tap min-w-tap -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-circle text-center text-[13px] font-semibold ${area
          ? 'border-2 border-text bg-accent/25'
          : unnamed
            ? 'bg-muted text-surface'
            : 'border border-line bg-white text-text'} ${selected ? 'ring-2 ring-text' : ''}`}
        style={{left: position.x, top: position.y}}>{marker.count}</button>;
    })}
    {!failed && <div className="absolute right-2 top-2 z-10 flex flex-col gap-1">
      <button type="button" aria-label={t('zoomIn')} disabled={!loaded}
        onClick={() => zoomBy(1)} className="flex size-9 items-center justify-center rounded-field bg-white text-[18px] disabled:opacity-40">+</button>
      <button type="button" aria-label={t('zoomOut')} disabled={!loaded}
        onClick={() => zoomBy(-1)} className="flex size-9 items-center justify-center rounded-field bg-white text-[18px] disabled:opacity-40">−</button>
    </div>}
    {!failed && limitHit && <p role="status" data-map-zoom-limit className="absolute left-2 top-12 z-10 max-w-[70%] rounded-chip bg-surface/90 px-2 py-1 text-meta text-muted">{t('zoomLimit')}</p>}
    <p className="pointer-events-none absolute bottom-1 right-2 z-10 rounded-chip bg-surface/85 px-1.5 text-[10px] text-muted">
      <a href={MAP_ATTRIBUTION_URL} target="_blank" rel="noopener noreferrer" className="pointer-events-auto">{t('attribution')}</a>
      {' · '}
      <a href={MAP_PROTOMAPS_URL} target="_blank" rel="noopener noreferrer" className="pointer-events-auto">{t('attributionProtomaps')}</a>
    </p>
  </div>;
}
