'use client';
/* eslint-disable @next/next/no-img-element -- Map tiles are plain same-origin PNGs from our own R2 bucket. */
import {useEffect, useMemo, useRef, useState} from 'react';
import {useTranslations} from 'next-intl';
import {
  clampZoom, latLngToWorld, MAP_MAX_ZOOM, MAP_MIN_ZOOM, MAP_TILE_SIZE, MAP_TILE_TIMEOUT_MS,
  tileUrl, viewportBounds, visibleTiles, worldToLatLng, type MapBounds,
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
  onBoundsChange?: (bounds: MapBounds) => void;
  onZoomLimit?: () => void;
  onTilesFailed?: () => void;
  tileTimeoutMs?: number;
  className?: string;
};

const VIEW_WIDTH = 640;
const VIEW_HEIGHT = 440;

/** One map component for both maps. Tiles are always same-origin
 * (/api/map/tiles/...); no outside map service is contacted. */
export default function MealMap({
  center, zoom, minZoom = MAP_MIN_ZOOM, maxZoom = MAP_MAX_ZOOM, markers, selectedId,
  onMarker, onBoundsChange, onZoomLimit, onTilesFailed, tileTimeoutMs = MAP_TILE_TIMEOUT_MS, className = '',
}: Props) {
  const t = useTranslations('map');
  const [view, setView] = useState({center, zoom: clampZoom(zoom, minZoom, maxZoom)});
  const [loaded, setLoaded] = useState<Set<string>>(new Set());
  const [failed, setFailed] = useState(false);
  const [limitHit, setLimitHit] = useState(false);
  const [drag, setDrag] = useState<{x: number; y: number} | null>(null);
  const [serverView, setServerView] = useState(`${center[0]},${center[1]},${zoom}`);
  const propsKey = `${center[0]},${center[1]},${zoom}`;
  if (serverView !== propsKey) {
    setServerView(propsKey);
    setView({center, zoom: clampZoom(zoom, minZoom, maxZoom)});
    setLoaded(new Set());
    setFailed(false);
  }

  const tiles = useMemo(() => visibleTiles(view.center, view.zoom, VIEW_WIDTH, VIEW_HEIGHT), [view]);
  const tileKeys = tiles.map(tile => `${tile.z}/${tile.x}/${tile.y}`).join('|');
  const [tileSet, setTileSet] = useState(tileKeys);
  if (tileSet !== tileKeys) {
    setTileSet(tileKeys);
    setLoaded(new Set());
    setFailed(false);
  }

  const allLoaded = tiles.length > 0 && tiles.every(tile => loaded.has(`${tile.z}/${tile.x}/${tile.y}`));
  useEffect(() => {
    if (failed || allLoaded) return;
    const timer = setTimeout(() => setFailed(true), tileTimeoutMs);
    return () => clearTimeout(timer);
  }, [tileKeys, tileTimeoutMs, failed, allLoaded]);

  const centerLat = view.center[0], centerLng = view.center[1];
  const boundsRef = useRef(onBoundsChange);
  useEffect(() => { boundsRef.current = onBoundsChange; }, [onBoundsChange]);
  useEffect(() => {
    boundsRef.current?.(viewportBounds([centerLat, centerLng], view.zoom, VIEW_WIDTH, VIEW_HEIGHT));
  }, [centerLat, centerLng, view.zoom]);

  const failedRef = useRef(onTilesFailed);
  useEffect(() => { failedRef.current = onTilesFailed; }, [onTilesFailed]);
  useEffect(() => { if (failed) failedRef.current?.(); }, [failed]);

  const setZoom = (next: number) => {
    const clamped = clampZoom(next, minZoom, maxZoom);
    if (next > maxZoom) { setLimitHit(true); onZoomLimit?.(); }
    else setLimitHit(false);
    if (clamped !== view.zoom) setView({...view, zoom: clamped});
  };

  const pan = (dx: number, dy: number) => {
    const world = latLngToWorld(view.center[0], view.center[1], view.zoom);
    const next = worldToLatLng(world.x + dx, world.y + dy, view.zoom);
    setView({...view, center: [Math.max(-85, Math.min(85, next.lat)), ((next.lng + 540) % 360) - 180]});
  };

  const centerWorld = latLngToWorld(view.center[0], view.center[1], view.zoom);
  const tileLeft = (tile: {x: number; y: number}) => {
    const tileWorld = {x: tile.x * MAP_TILE_SIZE, y: tile.y * MAP_TILE_SIZE};
    return {left: tileWorld.x - centerWorld.x + VIEW_WIDTH / 2, top: tileWorld.y - centerWorld.y + VIEW_HEIGHT / 2};
  };

  return <div data-meal-map className={`relative overflow-hidden rounded-field bg-card ${className}`}
    style={{height: VIEW_HEIGHT}} onPointerDown={event => setDrag({x: event.clientX, y: event.clientY})}
    onPointerMove={event => { if (!drag) return; pan(drag.x - event.clientX, drag.y - event.clientY); setDrag({x: event.clientX, y: event.clientY}); }}
    onPointerUp={() => setDrag(null)} onPointerLeave={() => setDrag(null)}>
    {failed ? <div className="flex h-full items-center justify-center p-4" data-map-tiles-failed /> : <>
      {tiles.map(tile => {
        const key = `${tile.z}/${tile.x}/${tile.y}`;
        const position = tileLeft(tile);
        return <img key={key} src={tileUrl(tile.z, tile.x, tile.y)} alt="" draggable={false}
          data-map-tile={key} width={MAP_TILE_SIZE} height={MAP_TILE_SIZE}
          className="pointer-events-none absolute max-w-none select-none"
          style={{left: position.left, top: position.top}}
          onLoad={() => setLoaded(previous => new Set(previous).add(key))}
          onError={() => setFailed(true)}/>;
      })}
      {!allLoaded && !failed && <p role="status" className="absolute left-2 top-2 rounded-chip bg-surface/90 px-2 py-1 text-meta text-muted">{t('loading')}</p>}
    </>}
    {markers.map(marker => {
      const world = latLngToWorld(marker.lat, marker.lng, view.zoom);
      const left = world.x - centerWorld.x + VIEW_WIDTH / 2;
      const top = world.y - centerWorld.y + VIEW_HEIGHT / 2;
      const selected = marker.id === selectedId;
      const unnamed = marker.kind === 'unnamed';
      const area = marker.kind === 'area';
      return <button key={marker.id} type="button" data-map-marker={marker.id} data-kind={marker.kind}
        aria-label={marker.label} aria-pressed={selected}
        onClick={event => { event.stopPropagation(); onMarker?.(marker.id); }}
        className={`absolute -translate-x-1/2 -translate-y-1/2 rounded-circle text-center text-[13px] font-semibold ${area
          ? 'flex size-12 items-center justify-center border-2 border-text bg-accent/25'
          : unnamed
            ? 'flex size-9 items-center justify-center bg-muted text-surface'
            : 'flex size-9 items-center justify-center border border-line bg-white text-text'} ${selected ? 'ring-2 ring-text' : ''}`}
        style={{left, top}}>{marker.count}</button>;
    })}
    <div className="absolute right-2 top-2 flex flex-col gap-1">
      <button type="button" aria-label={t('zoomIn')} disabled={view.zoom >= maxZoom}
        onClick={() => setZoom(view.zoom + 1)} className="flex size-9 items-center justify-center rounded-field bg-white text-[18px] disabled:opacity-40">+</button>
      <button type="button" aria-label={t('zoomOut')} disabled={view.zoom <= minZoom}
        onClick={() => setZoom(view.zoom - 1)} className="flex size-9 items-center justify-center rounded-field bg-white text-[18px] disabled:opacity-40">−</button>
    </div>
    {limitHit && view.zoom >= maxZoom && <p role="status" data-map-zoom-limit className="absolute left-2 top-12 max-w-[70%] rounded-chip bg-surface/90 px-2 py-1 text-meta text-muted">{t('zoomLimit')}</p>}
    <p className="pointer-events-none absolute bottom-1 right-2 rounded-chip bg-surface/85 px-1.5 text-[10px] text-muted">{t('attribution')}</p>
  </div>;
}
